// O'yin ovoz tizimi: barcha ovozlar WebAudio orqali protsedural sintez qilinadi (asset yo'q).
// Grafik: ovoz -> [filtr] -> gain -> panner -> bus (sfx | ui | ambient) -> kompressor -> master -> chiqish.

import type { SimEvent } from '../sim/types';
import type { Settings } from '../ui/settings';
import { MILLI_TO_PX, type Camera } from './camera';

/** Audio tizimi uchun kerakli sozlamalar qismi. */
export type AudioSettings = Pick<Settings, 'masterVolume' | 'sfxVolume' | 'uiVolume' | 'muted' | 'ambient'>;

/** Bir vaqtda chalinadigan ovozlar soni chegarasi. */
const MAX_VOICES = 24;
/** Muhim ovozlar (UI, katta portlashlar) uchun qo'shimcha zaxira. */
const PRIORITY_EXTRA = 8;
/** Tezlik cheklovi oynasi (sekund). */
const RATE_WINDOW = 0.05;
/** Bir oynada bir turdagi ovozlar soni. */
const RATE_LIMIT: Record<string, number> = {
  bullet: 3,
  shell: 2,
  missile: 2,
  laser: 2,
  flak: 2,
  flame: 1,
  impact: 2,
  boom: 3,
  death: 3,
  bigDeath: 2,
};

/** Ovoz manzili (bus). */
type BusName = 'sfx' | 'ui';

interface Spatial {
  gain: number;
  pan: number;
  /** 0..1, uzoqlik yoki tuman sababli bo'g'iqlik. */
  muffle: number;
}

interface NoiseOpts {
  buf?: AudioBuffer;
  dur: number;
  gain: number;
  attack?: number;
  filter: BiquadFilterType;
  f0: number;
  f1?: number;
  q?: number;
  delay?: number;
  rate?: number;
}

interface ToneOpts {
  type: OscillatorType;
  f0: number;
  f1?: number;
  dur: number;
  gain: number;
  attack?: number;
  delay?: number;
  /** Ixtiyoriy pastki o'tkazgich filtr chastotasi. */
  lp?: number;
  /** Sustain uzunligi (sekund): shu vaqtgacha to'liq balandlik, keyin so'nish. */
  hold?: number;
}

type AudioCtor = typeof AudioContext;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses: Record<BusName, GainNode> | null = null;
  private ambientBus: GainNode | null = null;
  private white: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;

  private settings: AudioSettings;
  private paused = false;
  private mutedOverride = false;
  private readonly supported: boolean;

  /** Faol ovozlarning tugash vaqtlari (ctx.currentTime bo'yicha). */
  private voiceEnds: number[] = [];
  /** Tezlik cheklovi: tur -> [oyna boshi, hisob]. */
  private rate = new Map<string, { t: number; n: number }>();
  /** Kulgi (cooldown) vaqtlari: kalit -> keyingi ruxsat etilgan vaqt (ms, performance.now). */
  private cooldowns = new Map<string, number>();

  private ambientNodes: AudioNode[] = [];
  private ambientSources: AudioScheduledSourceNode[] = [];

  constructor(settings: AudioSettings) {
    this.settings = { ...settings };
    this.supported = audioCtor() !== null;
  }

  // ------------------------------------------------------------------ hayot sikli

  /** Birinchi foydalanuvchi harakatida (pointerdown/keydown) chaqiriladi. Takroriy chaqiruv xavfsiz. */
  unlock(): void {
    if (!this.supported) return;
    if (!this.ctx) {
      try {
        this.init();
      } catch {
        this.ctx = null;
        return;
      }
    }
    const ctx = this.ctx;
    if (ctx && ctx.state === 'suspended' && !this.paused) void ctx.resume().catch(() => undefined);
  }

  private init(): void {
    const Ctor = audioCtor();
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;

    const master = ctx.createGain();
    master.gain.value = 0;
    comp.connect(master);
    master.connect(ctx.destination);

    const sfx = ctx.createGain();
    const ui = ctx.createGain();
    const amb = ctx.createGain();
    sfx.connect(comp);
    ui.connect(comp);
    amb.connect(comp);

    this.master = master;
    this.buses = { sfx, ui };
    this.ambientBus = amb;

    // Shovqin buferlari bir marta yaratiladi va qayta ishlatiladi.
    const len = Math.floor(ctx.sampleRate * 2);
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    const wd = this.white.getChannelData(0);
    for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const bd = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      bd[i] = last * 3.5;
    }

    this.applyGains(true);
    this.updateAmbient();
  }

  /** Sozlamalarni qo'llash (balandliklar, ovozsiz, muhit). */
  applySettings(s: AudioSettings): void {
    this.settings = {
      masterVolume: s.masterVolume,
      sfxVolume: s.sfxVolume,
      uiVolume: s.uiVolume,
      muted: s.muted,
      ambient: s.ambient,
    };
    this.applyGains(false);
    this.updateAmbient();
  }

  /** Pauza: AudioContext to'xtatiladi (CPU tejaladi). */
  setPaused(p: boolean): void {
    this.paused = p;
    const ctx = this.ctx;
    if (!ctx) return;
    if (p) {
      if (ctx.state === 'running') void ctx.suspend().catch(() => undefined);
    } else if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  }

  /** Vaqtincha ovozsiz qilish (sozlamadagi `muted` dan mustaqil, masalan, oyna yashirilganda). */
  setMuted(m: boolean): void {
    this.mutedOverride = m;
    this.applyGains(false);
  }

  private applyGains(immediate: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.buses || !this.ambientBus) return;
    const s = this.settings;
    const silent = s.muted || this.mutedOverride;
    const set = (p: AudioParam, v: number): void => {
      if (immediate) {
        p.cancelScheduledValues(ctx.currentTime);
        p.setValueAtTime(v, ctx.currentTime);
      } else {
        p.cancelScheduledValues(ctx.currentTime);
        p.setTargetAtTime(v, ctx.currentTime, 0.05);
      }
    };
    set(this.master.gain, silent ? 0 : clamp01(s.masterVolume));
    set(this.buses.sfx.gain, clamp01(s.sfxVolume) * 0.8);
    set(this.buses.ui.gain, clamp01(s.uiVolume) * 0.9);
    set(this.ambientBus.gain, clamp01(s.sfxVolume) * 0.5);
  }

  private get live(): boolean {
    return !!this.ctx && !this.paused && this.ctx.state === 'running' && !this.settings.muted && !this.mutedOverride;
  }

  // ------------------------------------------------------------------ ovoz cheklovlari

  private activeVoices(now: number): number {
    const v = this.voiceEnds;
    let w = 0;
    for (let i = 0; i < v.length; i++) if (v[i] > now) v[w++] = v[i];
    v.length = w;
    return w;
  }

  /** Ovoz uchun joy so'rash; ruxsat berilsa tugash vaqti ro'yxatga olinadi. */
  private claimVoice(dur: number, priority: boolean): boolean {
    const now = this.ctx!.currentTime;
    const n = this.activeVoices(now);
    if (n >= MAX_VOICES + (priority ? PRIORITY_EXTRA : 0)) return false;
    this.voiceEnds.push(now + dur);
    return true;
  }

  private rateOk(kind: string): boolean {
    const now = this.ctx!.currentTime;
    const lim = RATE_LIMIT[kind] ?? 2;
    let r = this.rate.get(kind);
    if (!r || now - r.t >= RATE_WINDOW) {
      r = { t: now, n: 0 };
      this.rate.set(kind, r);
    }
    if (r.n >= lim) return false;
    r.n++;
    return true;
  }

  private cooldownOk(key: string, ms: number): boolean {
    const now = performance.now();
    const next = this.cooldowns.get(key) ?? 0;
    if (now < next) return false;
    this.cooldowns.set(key, now + ms);
    return true;
  }

  // ------------------------------------------------------------------ fazoviylik

  /** (x, y) — sim koordinatalari (milli-tile). null — eshitilmaydigan darajada uzoq. */
  private spatial(cam: Camera, mx: number, my: number): Spatial | null {
    const wx = mx * MILLI_TO_PX;
    const wy = my * MILLI_TO_PX;
    const hw = Math.max(1, cam.viewW / 2);
    const hh = Math.max(1, cam.viewH / 2);
    const nx = ((wx - cam.cx) * cam.zoom) / hw;
    const ny = ((wy - cam.cy) * cam.zoom) / hh;
    const d = Math.sqrt(nx * nx + ny * ny);
    const onScreen = Math.abs(nx) <= 1 && Math.abs(ny) <= 1;
    let gain: number;
    let muffle: number;
    if (onScreen) {
      gain = 1 - 0.3 * Math.min(1, d);
      muffle = 0;
    } else {
      // Ekrandan tashqarida: keskin pasayish va bo'g'iqlik.
      const over = Math.max(0, d - 1);
      gain = 0.45 * Math.exp(-over * 1.4);
      muffle = clamp01(0.4 + over * 0.5);
    }
    // Uzoqlashtirilganda (kichik zoom) jang biroz pastroq eshitiladi.
    gain *= 0.6 + 0.4 * Math.min(1, Math.pow(cam.zoom, 0.5));
    if (gain < 0.03) return null;
    const pan = Math.max(-1, Math.min(1, nx * 0.75));
    return { gain, pan, muffle };
  }

  // ------------------------------------------------------------------ sintez primitivlari

  /** Zanjir oxiri: gain -> (panner) -> bus. Qaytaradi: kirish tuguni. */
  private chainOut(bus: BusName, pan: number, nodes: AudioNode[]): AudioNode {
    const ctx = this.ctx!;
    let out: AudioNode = this.buses![bus];
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      p.connect(out);
      nodes.push(p);
      out = p;
    }
    return out;
  }

  private envelope(g: GainNode, t: number, peak: number, attack: number, dur: number, hold = 0): void {
    const p = g.gain;
    p.setValueAtTime(0.0001, t);
    p.linearRampToValueAtTime(peak, t + attack);
    if (hold > 0) p.setValueAtTime(peak, t + attack + hold);
    p.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + hold + 0.005, dur));
  }

  private cleanup(src: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    src.onended = () => {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // allaqachon uzilgan
        }
      }
    };
  }

  private noise(bus: BusName, pan: number, o: NoiseOpts): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + (o.delay ?? 0) + 0.005;
    const buf = o.buf ?? this.white!;
    const nodes: AudioNode[] = [];
    const out = this.chainOut(bus, pan, nodes);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = o.dur > buf.duration - 0.1;
    if (o.rate) src.playbackRate.value = o.rate;
    const f = ctx.createBiquadFilter();
    f.type = o.filter;
    f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1 !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    const g = ctx.createGain();
    this.envelope(g, t, o.gain, o.attack ?? 0.002, o.dur);

    src.connect(f);
    f.connect(g);
    g.connect(out);
    nodes.push(src, f, g);
    this.cleanup(src, nodes);
    // Bufer ichida tasodifiy joydan boshlash — har safar biroz boshqacha.
    const offset = src.loop ? 0 : Math.random() * Math.max(0, buf.duration - o.dur - 0.05);
    src.start(t, offset);
    src.stop(t + o.dur + 0.03);
  }

  private tone(bus: BusName, pan: number, o: ToneOpts): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + (o.delay ?? 0) + 0.005;
    const nodes: AudioNode[] = [];
    const out = this.chainOut(bus, pan, nodes);

    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(10, o.f1), t + o.dur);
    const g = ctx.createGain();
    this.envelope(g, t, o.gain, o.attack ?? 0.003, o.dur, o.hold ?? 0);

    let head: AudioNode = osc;
    if (o.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lp;
      osc.connect(f);
      head = f;
      nodes.push(f);
    }
    head.connect(g);
    g.connect(out);
    nodes.push(osc, g);
    this.cleanup(osc, nodes);
    osc.start(t);
    osc.stop(t + o.dur + 0.03);
  }

  // ------------------------------------------------------------------ jang ovozlari

  /** Sim hodisalarini ovozga aylantirish. Har kadrda (yoki har sim qadamidan keyin) chaqiriladi.
   *  isVisible(x, y) — sim koordinatalari (milli-tile) bo'yicha mahalliy jamoaga ko'rinadimi (tuman). */
  handleEvents(events: readonly SimEvent[], cam: Camera, localTeam: number, isVisible?: (x: number, y: number) => boolean): void {
    if (!this.live || events.length === 0) return;
    for (const e of events) {
      switch (e.type) {
        case 'shot': {
          const vis = !isVisible || isVisible(e.x1, e.y1) || isVisible(e.x2, e.y2);
          if (!vis) break; // tuman ichidagi o'qlar eshitilmaydi
          const sp = this.spatial(cam, e.x1, e.y1);
          if (sp) this.shot(e.kind, sp);
          break;
        }
        case 'hit': {
          const sp = this.spatial(cam, e.x, e.y);
          if (!sp) break;
          if (isVisible && !isVisible(e.x, e.y)) {
            if (e.splash <= 0) break;
            sp.gain *= 0.4;
            sp.muffle = Math.max(sp.muffle, 0.8);
          }
          this.hit(e.splash, sp);
          break;
        }
        case 'death': {
          const sp = this.spatial(cam, e.x, e.y);
          if (!sp) break;
          if (isVisible && !isVisible(e.x, e.y)) {
            sp.gain *= 0.4;
            sp.muffle = Math.max(sp.muffle, 0.8);
          }
          this.death(e.building, sp);
          break;
        }
        case 'built':
          if (e.team === localTeam) this.cueBuilt();
          break;
        case 'produced':
          if (e.team === localTeam) this.cueProduced();
          break;
        case 'underAttack':
          if (e.team === localTeam) {
            if (e.building) this.cueUnderAttack();
            else this.cueUnitsAttacked();
          }
          break;
        case 'notEnoughCredits':
          if (e.team === localTeam) this.cueNoCredits();
          break;
        case 'playerDefeated':
          if (e.team === localTeam) this.defeat();
          else this.cueEnemyDestroyed();
          break;
        case 'nukeLaunch':
          this.cueNukeLaunch(e.team === localTeam);
          break;
        case 'intercept': {
          if (e.kind === 'nuke') {
            const sp = this.spatial(cam, e.x, e.y);
            if (sp && this.rateOk('boom')) this.explosion(1, sp, true);
          }
          break;
        }
      }
    }
  }

  /** Bo'g'iqlik bo'yicha filtr chastotasini pasaytirish. */
  private mf(freq: number, sp: Spatial): number {
    return freq * (1 - 0.75 * sp.muffle);
  }

  private jitter(f: number, amt = 0.06): number {
    return f * (1 + (Math.random() * 2 - 1) * amt);
  }

  private shot(kind: string, sp: Spatial): void {
    const k = RATE_LIMIT[kind] !== undefined ? kind : 'bullet';
    const g = sp.gain;
    switch (k) {
      case 'bullet': {
        if (!this.rateOk(k) || !this.claimVoice(0.06, false)) return;
        this.noise('sfx', sp.pan, { dur: 0.045, gain: 0.32 * g, filter: 'bandpass', f0: this.mf(this.jitter(2600, 0.15), sp), q: 1.2 });
        this.tone('sfx', sp.pan, { type: 'square', f0: this.jitter(700), f1: 180, dur: 0.03, gain: 0.07 * g, lp: this.mf(3000, sp) });
        break;
      }
      case 'shell': {
        if (!this.rateOk(k) || !this.claimVoice(0.25, false)) return;
        this.tone('sfx', sp.pan, { type: 'sine', f0: this.jitter(150), f1: 42, dur: 0.22, gain: 0.55 * g });
        this.noise('sfx', sp.pan, { dur: 0.16, gain: 0.3 * g, filter: 'lowpass', f0: this.mf(1400, sp), f1: 180, q: 0.8 });
        break;
      }
      case 'missile': {
        if (!this.rateOk(k) || !this.claimVoice(0.4, false)) return;
        this.noise('sfx', sp.pan, { dur: 0.38, gain: 0.28 * g, attack: 0.04, filter: 'bandpass', f0: this.mf(this.jitter(700), sp), f1: this.mf(2600, sp), q: 2.2 });
        this.noise('sfx', sp.pan, { dur: 0.06, gain: 0.15 * g, filter: 'highpass', f0: this.mf(1800, sp) });
        break;
      }
      case 'laser': {
        if (!this.rateOk(k) || !this.claimVoice(0.22, false)) return;
        this.tone('sfx', sp.pan, { type: 'sawtooth', f0: this.jitter(1900), f1: 220, dur: 0.2, gain: 0.13 * g, lp: this.mf(5000, sp) });
        this.tone('sfx', sp.pan, { type: 'sine', f0: this.jitter(2800), f1: 700, dur: 0.16, gain: 0.1 * g });
        break;
      }
      case 'flame': {
        // Olov purkagich: past "vush" + mayda chirsillash. Tez-tez otadi — qattiq cheklangan.
        if (!this.rateOk(k) || !this.cooldownOk('flame', 140) || !this.claimVoice(0.2, false)) return;
        this.noise('sfx', sp.pan, { buf: this.brown ?? undefined, dur: 0.2, gain: 0.2 * g, attack: 0.03, filter: 'lowpass', f0: this.mf(this.jitter(900, 0.2), sp), f1: 300, q: 0.7 });
        if (Math.random() < 0.5) this.noise('sfx', sp.pan, { dur: 0.04, gain: 0.07 * g, filter: 'highpass', f0: this.mf(this.jitter(3200, 0.25), sp), q: 0.8, delay: Math.random() * 0.08 });
        break;
      }
      case 'flak': {
        if (!this.rateOk(k) || !this.claimVoice(0.08, false)) return;
        this.noise('sfx', sp.pan, { dur: 0.07, gain: 0.36 * g, filter: 'highpass', f0: this.mf(this.jitter(1300, 0.2), sp), q: 0.9 });
        this.tone('sfx', sp.pan, { type: 'triangle', f0: this.jitter(320), f1: 110, dur: 0.06, gain: 0.18 * g });
        break;
      }
    }
  }

  private hit(splash: number, sp: Spatial): void {
    if (splash <= 0) {
      // Kichik zarba — juda past va qattiq cheklangan.
      if (!this.rateOk('impact') || !this.claimVoice(0.04, false)) return;
      this.noise('sfx', sp.pan, { dur: 0.035, gain: 0.1 * sp.gain, filter: 'bandpass', f0: this.mf(this.jitter(1600, 0.2), sp), q: 1.5 });
      return;
    }
    if (splash >= 4000) {
      // atom portlashi: uzoqdan ham eshitiladi, uzun gumburlash
      this.explosion(1, { ...sp, gain: Math.max(sp.gain, 0.8) }, true);
      this.tone('sfx', sp.pan, { type: 'sine', f0: 70, f1: 24, dur: 2.6, gain: 0.7 });
      this.noise('sfx', sp.pan, { buf: this.brown ?? undefined, dur: 3, gain: 0.5, attack: 0.05, filter: 'lowpass', f0: 600, f1: 80, q: 0.7 });
      return;
    }
    const size = clamp01(splash / 1400);
    if (!this.rateOk('boom')) return;
    this.explosion(size, sp, size > 0.6);
  }

  private death(building: boolean, sp: Spatial): void {
    if (building) {
      if (!this.rateOk('bigDeath')) return;
      this.explosion(1, sp, true);
      // Past chastotali gumburlash.
      if (!this.claimVoice(2.0, true)) return;
      this.noise('sfx', sp.pan, { buf: this.brown!, dur: 2.0, attack: 0.05, gain: 0.7 * sp.gain, filter: 'lowpass', f0: 220, f1: 60, q: 0.7 });
      this.tone('sfx', sp.pan, { type: 'sine', f0: 55, f1: 26, dur: 1.4, gain: 0.45 * sp.gain, attack: 0.02 });
    } else {
      if (!this.rateOk('death')) return;
      this.explosion(0.5, sp, false);
    }
  }

  /** size: 0..1. */
  private explosion(size: number, sp: Spatial, priority: boolean): void {
    const dur = 0.28 + 0.65 * size;
    if (!this.claimVoice(dur, priority)) return;
    const g = sp.gain;
    this.noise('sfx', sp.pan, {
      dur,
      attack: 0.004,
      gain: (0.35 + 0.4 * size) * g,
      filter: 'lowpass',
      f0: this.mf(this.jitter(3000 - 1500 * size, 0.1), sp),
      f1: 120,
      q: 0.6,
    });
    this.tone('sfx', sp.pan, { type: 'sine', f0: this.jitter(100 - 30 * size), f1: 32, dur: 0.2 + 0.4 * size, gain: (0.4 + 0.35 * size) * g });
    if (size > 0.4) {
      // Shag'al/qirralar: qisqa yuqori chastotali qatlam.
      this.noise('sfx', sp.pan, { dur: 0.12, gain: 0.12 * g, filter: 'highpass', f0: this.mf(2500, sp), delay: 0.01 });
    }
  }

  // ------------------------------------------------------------------ UI va ogohlantirishlar

  private uiReady(dur: number): boolean {
    return this.live && this.claimVoice(dur, true);
  }

  private cueBuilt(): void {
    if (!this.cooldownOk('built', 150) || !this.uiReady(0.7)) return;
    const notes = [660, 880, 1320];
    notes.forEach((f, i) => this.tone('ui', 0, { type: 'sine', f0: f, dur: 0.5, gain: 0.14, delay: i * 0.08, attack: 0.005 }));
    this.tone('ui', 0, { type: 'triangle', f0: 1320, dur: 0.35, gain: 0.05, delay: 0.16 });
  }

  private cueProduced(): void {
    if (!this.cooldownOk('produced', 250) || !this.uiReady(0.12)) return;
    this.tone('ui', 0, { type: 'sine', f0: 520, f1: 780, dur: 0.09, gain: 0.1, attack: 0.004 });
  }

  /** Atom raketa uchirildi: o'zimizniki — past signal, dushmanniki — uzun sirena. */
  private cueNukeLaunch(own: boolean): void {
    if (!this.uiReady(0.8)) return;
    if (own) {
      this.tone('ui', 0, { type: 'sawtooth', f0: 180, f1: 520, dur: 1.2, gain: 0.1, lp: 1400 });
      return;
    }
    for (let i = 0; i < 3; i++) {
      this.tone('ui', 0, { type: 'sawtooth', f0: 380, f1: 760, dur: 0.6, gain: 0.11, delay: i * 0.65, lp: 2000 });
    }
  }

  private cueUnderAttack(): void {
    if (!this.cooldownOk('underAttack', 6000) || !this.uiReady(0.8)) return;
    for (let i = 0; i < 4; i++) {
      this.tone('ui', 0, { type: 'square', f0: i % 2 === 0 ? 620 : 460, dur: 0.14, hold: 0.09, gain: 0.09, delay: i * 0.16, attack: 0.006, lp: 1800 });
    }
  }

  /** Birliklar jangda: sirenadan yumshoqroq, ikki qisqa signal. */
  private cueUnitsAttacked(): void {
    if (!this.cooldownOk('unitsAttacked', 10000) || !this.uiReady(0.5)) return;
    for (let i = 0; i < 2; i++) {
      this.tone('ui', 0, { type: 'triangle', f0: 540, dur: 0.1, hold: 0.05, gain: 0.07, delay: i * 0.14, attack: 0.006, lp: 1600 });
    }
  }

  private cueNoCredits(): void {
    if (!this.cooldownOk('noCredits', 4000) || !this.uiReady(0.4)) return;
    this.tone('ui', 0, { type: 'sawtooth', f0: 110, dur: 0.35, hold: 0.2, gain: 0.12, attack: 0.01, lp: 600 });
    this.tone('ui', 0, { type: 'sawtooth', f0: 116, dur: 0.35, hold: 0.2, gain: 0.1, attack: 0.01, lp: 600 });
  }

  private cueEnemyDestroyed(): void {
    if (!this.cooldownOk('enemyDown', 1500) || !this.uiReady(1.0)) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => this.tone('ui', 0, { type: 'triangle', f0: f, dur: 0.45, gain: 0.13, delay: i * 0.09, attack: 0.006, lp: 4000 }));
  }

  /** Tugma bosilishi ovozi. */
  uiClick(): void {
    if (!this.cooldownOk('click', 30) || !this.uiReady(0.04)) return;
    this.tone('ui', 0, { type: 'triangle', f0: 1200, f1: 850, dur: 0.03, gain: 0.08, attack: 0.002 });
  }

  /** G'alaba jarangi. */
  victory(): void {
    if (!this.cooldownOk('sting', 3000) || !this.uiReady(2.0)) return;
    const arp = [392, 523.25, 659.25, 783.99];
    arp.forEach((f, i) => this.tone('ui', 0, { type: 'triangle', f0: f, dur: 0.3, gain: 0.13, delay: i * 0.11, lp: 4000 }));
    const chord = [523.25, 659.25, 783.99, 1046.5];
    for (const f of chord) this.tone('ui', 0, { type: 'sine', f0: f, dur: 1.5, hold: 0.5, gain: 0.08, delay: 0.46, attack: 0.02 });
  }

  /** Mag'lubiyat jarangi. */
  defeat(): void {
    if (!this.cooldownOk('sting', 3000) || !this.uiReady(2.2)) return;
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((f, i) => this.tone('ui', 0, { type: 'sawtooth', f0: f, dur: 0.42, hold: 0.2, gain: 0.08, delay: i * 0.28, attack: 0.01, lp: 1100 }));
    this.tone('ui', 0, { type: 'sine', f0: 65.4, dur: 1.8, hold: 0.6, gain: 0.25, delay: 0.84, attack: 0.05 });
  }

  // ------------------------------------------------------------------ fon muhiti

  private updateAmbient(): void {
    const ctx = this.ctx;
    if (!ctx || !this.ambientBus) return;
    const want = this.settings.ambient;
    const has = this.ambientSources.length > 0;
    if (want && !has) this.startAmbient();
    else if (!want && has) this.stopAmbient();
  }

  private startAmbient(): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    // Shamol: jigarrang shovqin + sekin LFO bilan suzuvchi filtr.
    const src = ctx.createBufferSource();
    src.buffer = this.brown;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 380;
    f.Q.value = 1.2;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(f.frequency);
    // Past g'uvillash.
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 48;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.015;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 2);
    src.connect(f);
    f.connect(g);
    hum.connect(humGain);
    humGain.connect(g);
    g.connect(this.ambientBus!);
    src.start(t);
    lfo.start(t);
    hum.start(t);
    this.ambientSources = [src, lfo, hum];
    this.ambientNodes = [src, f, lfo, lfoGain, hum, humGain, g];
  }

  private stopAmbient(): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const g = this.ambientNodes[this.ambientNodes.length - 1] as GainNode;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(0.0001, t + 0.6);
    const nodes = this.ambientNodes;
    const srcs = this.ambientSources;
    for (const s of srcs) s.stop(t + 0.7);
    srcs[0].onended = () => {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // e'tiborsiz
        }
      }
    };
    this.ambientSources = [];
    this.ambientNodes = [];
  }

  /** Butunlay yopish (masalan, sahifa yopilganda). */
  dispose(): void {
    const ctx = this.ctx;
    this.ctx = null;
    this.ambientSources = [];
    this.ambientNodes = [];
    if (ctx) void ctx.close().catch(() => undefined);
  }
}
