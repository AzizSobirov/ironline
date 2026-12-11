// AI qiyinlik darajalari. Barcha qiymatlar butun sonlar (tik, kredit, milli-tile, foiz).
import type { AiLevel } from '../types';

export interface AiParams {
  /** Necha tikda bir marta o'ylaydi. */
  interval: number;
  /** Quruvchilar soni: boshlang'ich va bo'sh resurs ko'p bo'lsa maksimal. */
  builders: number;
  buildersMax: number;
  /** Birinchi zavoddan oldin nechta ekstraktor (yoki shu tikdan keyin baribir). */
  factoryAfterExtractors: number;
  factoryAfterTick: number;
  /** Zavodlar chegarasi. */
  maxLandFactories: number;
  maxAirFactories: number;
  /** Havo zavodi qachondan (tik); 0 = ishlatmaydi. */
  airFromTick: number;
  /** Lab + titan; 0 = ishlatmaydi. */
  labFromTick: number;
  useArtillery: boolean;
  useBombers: boolean;
  /** Shu miqdordan ortiq kredit "bekor turgan pul" hisoblanadi — yangi zavod quriladi. */
  idleMoney: number;
  /** Turretlar: boshlanishi (tik), maksimal soni. */
  turretFromTick: number;
  maxTurrets: number;
  maxAaTurrets: number;
  /** Zavod navbatining uzunligi. */
  queueLen: number;
  /** Og'ir tank ulushi, foiz (vaqt o'tishi bilan +). */
  heavyPct: number;
  /** Hujum chegarasi: armiya qiymati (kredit) = base + perMin * daqiqa, cap bilan. */
  attackBase: number;
  attackPerMin: number;
  attackCap: number;
  /** To'lqin qiymati boshlang'ichning shu foizidan tushsa — qaytish. */
  regroupPct: number;
  /** Hujum paytida yangi birliklarni to'lqinga qo'shadimi. */
  reinforce: boolean;
  /** Bazaga hujumni sezish radiusi (milli-tile). */
  defendRadius: number;
  /** Hujumga chiqish: o'z armiyasi dushman armiyasining shu foizidan ko'p bo'lsa (0 = qaramaydi). */
  attackRatio: number;
  /** Chekinish: to'lqin atrofidagi dushman kuchi to'lqinning shu foizidan oshsa (0 = chekinmaydi). */
  retreatRatio: number;
  /** To'lqin birga yuradimi (sekinlarni kutadi). */
  cohesion: boolean;
  /** Birinchi hujumdan oldin kamida shuncha tik kutadi (yangi o'yinchiga nafas). */
  firstAttackTick: number;
  /** Ekstraktor uchun HQ'dan maksimal masofa, tile. */
  nodeRange: number;
  /** Ekstraktorlar hujumga uchrasa ham himoya qiladimi. */
  defendExtractors: boolean;
  /** Ta'mirlash: hp shu foizdan past bo'lsa. 0 = ta'mirlamaydi. */
  repairPct: number;
  /** Ekstraktor T2 yangilanishi: qachondan (tik; 0 = yo'q), bir vaqtda nechta, kamida qancha kredit bo'lsa. */
  upgradeFromTick: number;
  maxUpgrading: number;
  upgradeMinCredits: number;
  /** Turret/zenit/kredit zavodini T2 ga yangilaydimi (ekstraktorlardan keyin). */
  defenseUpgrades: boolean;
  /**
   * Rejali mudofaa: upgradeFromTick dan shuncha daqiqa o'tgach turret/zenit hujumsiz ham T2 ga,
   * yana shuncha daqiqadan keyin (lab bo'lsa) T3 ga yangilanadi. 0 = faqat hujumga javoban.
   */
  defenseTechMin: number;
  /** Kredit zavodlari chegarasi (bo'sh resurs nuqtalari tugagach quriladi). 0 = qurmaydi. */
  maxMints: number;
  /** Har zavod uchun kerakli daromad (kredit/s): daromad oshsa yangi quruqlik zavodi. */
  incomePerFactory: number;
  /** Yig'ilish nuqtasida ta'mirlash maskani: qachondan (tik; 0 = qurmaydi). */
  repairBayFromTick: number;
  /** Armiya hajmi chegarasi (kredit qiymati) = base + perMin * daqiqa; 0 = cheklanmagan. Easy uchun: katta to'lqin yig'ib qo'ymasin. */
  armyCapBase: number;
  armyCapPerMin: number;
  /** Dushman tarkibiga qarab birlik tanlash kuchi, foiz (0 = tasodifiy aralash, 100 = to'liq qarshi tanlov). */
  counterPct: number;
}

const TABLE: Record<AiLevel, AiParams> = {
  // easy: yangi o'yinchiga nafas — birinchi hujum ~8.5 daqiqada, kichik to'lqinlar, sekin iqtisod
  easy: {
    interval: 40,
    builders: 2,
    buildersMax: 2,
    factoryAfterExtractors: 3,
    factoryAfterTick: 2400,
    maxLandFactories: 1,
    maxAirFactories: 0,
    airFromTick: 0,
    labFromTick: 0,
    useArtillery: false,
    useBombers: false,
    idleMoney: 1500,
    turretFromTick: 6000,
    maxTurrets: 1,
    maxAaTurrets: 1,
    queueLen: 1,
    heavyPct: 15,
    attackBase: 900,
    attackPerMin: 160,
    attackCap: 3000,
    regroupPct: 30,
    reinforce: false,
    defendRadius: 12000,
    attackRatio: 0,
    retreatRatio: 0,
    cohesion: false,
    firstAttackTick: 10200,
    nodeRange: 18,
    defendExtractors: false,
    repairPct: 0,
    upgradeFromTick: 12000,
    maxUpgrading: 1,
    upgradeMinCredits: 700,
    defenseUpgrades: false,
    defenseTechMin: 0,
    maxMints: 0,
    incomePerFactory: 45,
    repairBayFromTick: 0,
    counterPct: 0,
    armyCapBase: 2500,
    armyCapPerMin: 250,
  },
  normal: {
    interval: 20,
    builders: 3,
    buildersMax: 3,
    factoryAfterExtractors: 3,
    factoryAfterTick: 1800,
    maxLandFactories: 2,
    maxAirFactories: 1,
    airFromTick: 12000,
    labFromTick: 0,
    useArtillery: true,
    useBombers: false,
    idleMoney: 900,
    turretFromTick: 3600,
    maxTurrets: 3,
    maxAaTurrets: 2,
    queueLen: 2,
    heavyPct: 30,
    attackBase: 1600,
    attackPerMin: 220,
    attackCap: 6000,
    regroupPct: 45,
    reinforce: false,
    defendRadius: 15000,
    attackRatio: 110,
    retreatRatio: 170,
    cohesion: false,
    firstAttackTick: 6000,
    nodeRange: 40,
    defendExtractors: false,
    repairPct: 70,
    upgradeFromTick: 6000,
    maxUpgrading: 1,
    upgradeMinCredits: 500,
    defenseUpgrades: true,
    defenseTechMin: 6,
    maxMints: 1,
    incomePerFactory: 30,
    repairBayFromTick: 6000,
    counterPct: 20,
    armyCapBase: 0,
    armyCapPerMin: 0,
  },
  // hard: tezroq o'ylaydi (12 tik), kengroq iqtisod (barcha nuqtalar, 4 quruvchi, erta T2, 3 zavod), havo + titan
  hard: {
    interval: 12,
    builders: 3,
    buildersMax: 4,
    factoryAfterExtractors: 3,
    factoryAfterTick: 1800,
    maxLandFactories: 3,
    maxAirFactories: 1,
    airFromTick: 10800,
    labFromTick: 10800,
    useArtillery: true,
    useBombers: true,
    idleMoney: 900,
    turretFromTick: 3600,
    maxTurrets: 4,
    maxAaTurrets: 3,
    queueLen: 2,
    heavyPct: 30,
    attackBase: 1600,
    attackPerMin: 220,
    attackCap: 7000,
    regroupPct: 30,
    reinforce: false,
    defendRadius: 16000,
    attackRatio: 110,
    retreatRatio: 170,
    cohesion: false,
    firstAttackTick: 7200,
    nodeRange: 99,
    defendExtractors: false,
    repairPct: 80,
    upgradeFromTick: 3600,
    maxUpgrading: 2,
    upgradeMinCredits: 0,
    defenseUpgrades: true,
    defenseTechMin: 3,
    maxMints: 2,
    incomePerFactory: 25,
    repairBayFromTick: 4800,
    counterPct: 50,
    armyCapBase: 0,
    armyCapPerMin: 0,
  },
  // brutal: hard'dan ham tez (6 tik), keng iqtisod, erta va doimiy bosim, kuchli qarshi tanlov, birga yuruvchi to'lqinlar.
  // Bundan tashqari world.economy'da +50% daromad oladi.
  brutal: {
    interval: 6,
    builders: 4,
    buildersMax: 6,
    factoryAfterExtractors: 2,
    factoryAfterTick: 1200,
    maxLandFactories: 5,
    maxAirFactories: 2,
    airFromTick: 7200,
    labFromTick: 7200,
    useArtillery: true,
    useBombers: true,
    idleMoney: 600,
    turretFromTick: 2400,
    maxTurrets: 5,
    maxAaTurrets: 4,
    queueLen: 3,
    heavyPct: 40,
    attackBase: 1300,
    attackPerMin: 300,
    attackCap: 10000,
    regroupPct: 25,
    reinforce: true,
    defendRadius: 18000,
    attackRatio: 100,
    retreatRatio: 150,
    cohesion: true,
    firstAttackTick: 4800,
    nodeRange: 99,
    defendExtractors: true,
    repairPct: 85,
    upgradeFromTick: 2400,
    maxUpgrading: 3,
    upgradeMinCredits: 0,
    defenseUpgrades: true,
    defenseTechMin: 2,
    maxMints: 3,
    incomePerFactory: 18,
    repairBayFromTick: 3600,
    counterPct: 85,
    armyCapBase: 0,
    armyCapPerMin: 0,
  },
};

export function paramsFor(level: AiLevel): AiParams {
  return TABLE[level] ?? TABLE.normal;
}
