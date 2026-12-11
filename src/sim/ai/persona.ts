// AI "xarakteri": har bir AI o'yin boshida o'z seed'li Rng'si bilan uslub tanlaydi va parametrlarini
// biroz o'zgartiradi — bir xil darajadagi bir nechta AI bir xil narsani qurmaydi.
// Deterministik: faqat Rng (lockstep), butun sonlar.
import type { Rng } from '../math';
import type { AiLevel } from '../types';
import type { AiParams } from './params';

export type Style = 'balanced' | 'rush' | 'armor' | 'air' | 'artillery' | 'tech' | 'turtle' | 'raider';

export interface Persona {
  style: Style;
  /** Sevimli birliklar: tanlovda shu ro'yxatdan tasodifiy biri olinadi (variety foiz ehtimol bilan). */
  favorites: string[];
  /** Sevimli/tasodifiy birlik tanlash ehtimoli, foiz. */
  variety: number;
  /** Atom stansiyasi qurib, raketa uchiradimi. */
  useNuke: boolean;
  /** Yuk samolyoti bilan desant. */
  useTransport: boolean;
  /** Razvedka dronlari soni (aerodrom bo'lsa). */
  drones: number;
  /** Lazer qalqon tanklari ulushi: har shuncha jangovar birlikka bittadan (0 = faqat kerak bo'lsa). */
  pdEvery: number;
  /** Lazer turretlar (atom xavfisiz ham). */
  laserTurrets: number;
}

const STYLES: Style[] = ['balanced', 'rush', 'armor', 'air', 'artillery', 'tech', 'turtle', 'raider'];

/** v ni ±pct foizga tasodifiy o'zgartirish (0 bo'lsa 0 qoladi). */
function jitter(rng: Rng, v: number, pct: number): number {
  if (v === 0) return 0;
  return v + Math.trunc((v * (rng.int(2 * pct + 1) - pct)) / 100);
}

/** Xarakter tanlash va parametrlarni moslash (p — nusxa, o'zgartiriladi). */
export function makePersona(rng: Rng, level: AiLevel, p: AiParams): Persona {
  const style = STYLES[rng.int(STYLES.length)];
  const per: Persona = {
    style,
    favorites: [],
    variety: 15 + rng.int(16),
    useNuke: false,
    useTransport: false,
    drones: 1,
    pdEvery: 0,
    laserTurrets: 0,
  };

  // hammaga: vaqt va ulushlar biroz tasodifiy
  p.firstAttackTick = jitter(rng, p.firstAttackTick, 15);
  p.factoryAfterTick = jitter(rng, p.factoryAfterTick, 20);
  p.turretFromTick = jitter(rng, p.turretFromTick, 20);
  p.airFromTick = jitter(rng, p.airFromTick, 20);
  p.labFromTick = jitter(rng, p.labFromTick, 20);
  p.attackBase = jitter(rng, p.attackBase, 15);
  p.heavyPct = Math.max(5, Math.min(70, p.heavyPct + rng.int(21) - 10));

  const MIN = 1200;
  const hardish = level !== 'easy';
  switch (style) {
    case 'rush':
      p.firstAttackTick = Math.trunc((p.firstAttackTick * 70) / 100);
      p.attackBase = Math.trunc((p.attackBase * 75) / 100);
      p.heavyPct = Math.max(5, p.heavyPct - 15);
      p.maxTurrets = Math.max(1, p.maxTurrets - 1);
      p.reinforce = true;
      per.favorites = ['light_tank', 'flame_tank', 'hover', 'scout'];
      per.variety += 15;
      break;
    case 'armor':
      p.heavyPct = Math.min(75, p.heavyPct + 25);
      p.attackBase = Math.trunc((p.attackBase * 115) / 100);
      per.favorites = ['heavy_tank', 'mammoth', 'laser_tank', 'pd_tank'];
      per.pdEvery = 6;
      break;
    case 'air':
      p.airFromTick = p.airFromTick > 0 ? Math.trunc((p.airFromTick * 55) / 100) : 9 * MIN;
      p.maxAirFactories = Math.max(1, p.maxAirFactories + 1);
      p.useBombers = hardish;
      per.favorites = ['gunship', 'heavy_gunship', 'bomber', 'interceptor'];
      per.useTransport = hardish;
      per.drones = 2;
      break;
    case 'artillery':
      p.useArtillery = true;
      per.favorites = ['artillery', 'missile_tank', 'pd_tank', 'heavy_tank'];
      per.pdEvery = 5;
      break;
    case 'tech':
      p.labFromTick = p.labFromTick > 0 ? Math.trunc((p.labFromTick * 80) / 100) : hardish ? 13 * MIN : 0;
      p.firstAttackTick = Math.trunc((p.firstAttackTick * 115) / 100);
      per.favorites = ['laser_tank', 'missile_tank', 'pd_tank', 'titan'];
      per.useNuke = hardish;
      per.laserTurrets = 2;
      per.pdEvery = 7;
      break;
    case 'turtle':
      p.maxTurrets += 2;
      p.maxAaTurrets += 1;
      p.turretFromTick = Math.trunc((p.turretFromTick * 60) / 100);
      p.firstAttackTick = Math.trunc((p.firstAttackTick * 130) / 100);
      p.attackBase = Math.trunc((p.attackBase * 130) / 100);
      per.favorites = ['heavy_tank', 'artillery', 'pd_tank', 'aa_truck'];
      per.laserTurrets = 3;
      per.useNuke = level === 'hard' || level === 'brutal';
      break;
    case 'raider':
      p.airFromTick = p.airFromTick > 0 ? Math.trunc((p.airFromTick * 70) / 100) : 10 * MIN;
      p.maxAirFactories = Math.max(1, p.maxAirFactories);
      per.favorites = ['light_tank', 'flame_tank', 'hover'];
      per.useTransport = true;
      per.drones = 2;
      break;
    case 'balanced':
      per.useNuke = level === 'brutal' || (level === 'hard' && rng.int(2) === 0);
      per.useTransport = hardish && rng.int(3) === 0;
      per.pdEvery = rng.int(2) === 0 ? 8 : 0;
      break;
  }
  // texnologiya kerak bo'lgan uslublar: lab qurilishi
  if (per.useNuke && p.labFromTick === 0) p.labFromTick = 14 * MIN;
  return per;
}
