// Ma'lumotga asoslangan birlik/bino ta'riflari. Keyinchalik mod tizimi shu jadvalni
// JSON fayllardan to'ldiradi — sim kodiga tegmasdan.
// Barcha qiymatlar butun sonlar: masofa milli-tile (1 tile = 1000), vaqt tik (1 tik = 50 ms, 20 tik = 1 s).

export type MoveType = 'land' | 'hover' | 'air' | 'water' | 'none'; // 'none' = bino
export type ProjectileKind = 'bullet' | 'shell' | 'missile' | 'laser' | 'flak' | 'flame' | 'nuke' | 'antinuke';

export interface WeaponDef {
  range: number; // milli-tile
  damage: number;
  cooldown: number; // tik
  projectile: ProjectileKind;
  /** Snaryad tezligi, milli-tile/tik. 0 = bir zumda (laser/bullet). */
  speed: number;
  /** Portlash radiusi, milli-tile. 0 = faqat nishonga. */
  splash: number;
  targetsGround: boolean; // quruqlik/suv/hover/binolar
  targetsAir: boolean;
  /** Minimal masofa (artilleriya uchun), milli-tile. */
  minRange?: number;
  /** Binolarga zarar ko'paytiruvchisi, foiz (standart 100). Masalan bombardimonchi 300. */
  vsBuilding?: number;
  /**
   * Ko'p stvolli qurol: har stvolning nishon yo'nalishiga perpendikulyar siljishi (milli-tile; 1 px = 31.25).
   * Har otishda navbatdagi stvol otadi — snaryad shu stvoldan chiqadi. damage/cooldown — bitta stvol uchun.
   * Qiymatlar render/shapes.ts dagi stvollar bilan mos bo'lishi kerak.
   */
  barrels?: number[];
  /**
   * Lazer qalqon: ob'ektlarga emas, dushmanning uchib kelayotgan snaryadlariga (snaryad, raketa, flak,
   * atom raketa) otadi va ularni havoda yo'q qiladi. damage — snaryad "jon"idan ayiriladi.
   */
  intercept?: boolean;
  /**
   * Atomga qarshi mudofaa: zaxiradagi tutuvchi raketa bilan himoya hududiga (range radiusiga) tushadigan
   * dushman atom raketasini quvib, havoda yo'q qiladi. Raketa range ichiga kirgach uchiriladi; bitta
   * atom raketaga bitta tutuvchi. damage ishlatilmaydi.
   */
  antiNuke?: boolean;
}

export interface EntityDef {
  id: string;
  name: string;
  desc: string;
  /** 'missile' — zavodda zaxiraga ishlab chiqariladigan raketa (atom stansiyasi): sahnaga chiqmaydi. */
  category: 'unit' | 'building' | 'missile';
  hp: number;
  cost: number; // kredit
  buildTime: number; // tik
  /** To'qnashuv radiusi (milli-tile). Bino uchun footprint'dan hisoblanadi. */
  radius: number;
  /** Ko'rish masofasi, milli-tile (minimap / keyin tuman uchun). */
  sight: number;
  move: MoveType;
  speed: number; // milli-tile / tik (bino: 0)
  /** Bino o'lchami, tile'larda (kvadrat). Birlik uchun 0. */
  size: number;
  weapon?: WeaponDef;
  /** Zirh: har bir zarbadan ayiriladigan qat'iy son (flat). Zarba kamida 20% o'tadi (MIN_PIERCE_PCT). */
  armor: number;
  /** Bu ob'ekt qura oladigan narsalar: zavod uchun birliklar, quruvchi uchun binolar. */
  builds: string[];
  /** Quruvchi: qurish tezligi (har tikda qo'shiladigan qurilish nuqtasi; 1 = buildTime bo'yicha normal). */
  buildPower: number;
  /** Doimiy daromad, kredit / sekund. */
  income: number;
  /** Faqat resurs nuqtasi ustiga qurish mumkin. */
  onResource: boolean;
  /** Faqat suvga, qirg'oq yonida qurish mumkin (kema zavodi). */
  onWater: boolean;
  /** Mag'lubiyat sharti: bu turdagi ob'ekt(lar) qolmasa jamoa yutqazadi. */
  isCommander: boolean;
  /** Klaviatura tugmasi (qurish menyusida). */
  hotkey: string;
  /** Talab qilinadigan bino id'si (texnologiya). */
  requires?: string;
  /** Yangilanish (upgrade): shu bino ustida "ishlab chiqariladi" va tayyor bo'lgach bino joyida shu ta'rifga aylanadi. */
  upgradeFrom?: string;
  /** Ta'mirlash maskani: davolash radiusi (milli-tile, bino chetidan). 0 = davolamaydi. */
  healRange: number;
  /** Davolash tezligi: birlik maxHp'ining foizi / sekund. */
  healRate: number;
  /** Bir vaqtda davolanadigan birliklar soni. */
  healTargets: number;
  /** Transport: ichiga sig'adigan yuk birliklari (cargoSize yig'indisi). 0 = transport emas. */
  capacity: number;
  /** Raketa zaxirasi: bino bir vaqtda saqlay oladigan tayyor raketalar soni (atom stansiyasi). */
  stockMax: number;
}

/** Transportda birlik egallaydigan joy (o'lchamiga qarab); 0 = sig'maydi (havo, suv, juda katta). */
export function cargoSize(d: EntityDef): number {
  if (d.category !== 'unit' || (d.move !== 'land' && d.move !== 'hover')) return 0;
  if (d.radius <= 400) return 1;
  if (d.radius <= 500) return 2;
  if (d.radius <= 600) return 3;
  return 0;
}

/** Zirh qancha bo'lmasin, zarbaning kamida shu foizi o'tadi. */
export const MIN_PIERCE_PCT = 20;

/** Zirhdan keyingi zarar (butun son, kamida 1). */
export function armorDamage(raw: number, armor: number): number {
  return Math.max(1, raw - armor, Math.floor((raw * MIN_PIERCE_PCT) / 100));
}

const W = (w: Partial<WeaponDef> & Pick<WeaponDef, 'range' | 'damage' | 'cooldown'>): WeaponDef => ({
  projectile: 'bullet',
  speed: 0,
  splash: 0,
  targetsGround: true,
  targetsAir: false,
  ...w,
});

type DefInput = Partial<EntityDef> & Pick<EntityDef, 'id' | 'name' | 'category' | 'hp' | 'cost' | 'buildTime'>;

function def(d: DefInput): EntityDef {
  const isB = d.category === 'building';
  const size = d.size ?? (isB ? 2 : 0);
  const r: EntityDef = {
    desc: '',
    radius: isB ? size * 500 : 350,
    sight: 8000,
    move: isB ? 'none' : 'land',
    speed: 0,
    size,
    armor: 0,
    builds: [],
    buildPower: 0,
    income: 0,
    onResource: false,
    onWater: false,
    healRange: 0,
    healRate: 0,
    healTargets: 4,
    capacity: 0,
    stockMax: 0,
    isCommander: false,
    hotkey: '',
    ...d,
  };
  // Qurolli bino (turret/zenit/shtab) o'zi otadigan masofani ko'radi: aks holda tuman ichidagi
  // ko'rinmas nishonga otib, o'yinchi o'q qayoqqa ketayotganini ko'rmasdi.
  // (Atomga qarshi mudofaa bundan mustasno: uning masofasi — himoya hududi, ko'rish emas.)
  if (isB && r.weapon && !r.weapon.antiNuke) r.sight = Math.max(r.sight, r.weapon.range + 1000);
  return r;
}

// --------------------------------------------------------------------- binolar
// Balans eslatmasi (dps = damage * 20 / cooldown; zarba = max(raw - zirh, 20% raw); binoga avval vsBuilding):
//   iqtisod: HQ 10/s, ekstraktor 8/s (250, qoplash ~31 s), ekstraktor T2 14/s, kredit zavodi 12/s (900, ~75 s),
//   kredit zavodi T2 24/s (+700). Bir zavod ~30-35 kredit/s sarflaydi. Nuqtalar har doim birinchi investitsiya.
//   tosh-qaychi-qog'oz: yengil tank > artilleriya/zenit/razvedka; og'ir tank > yengil (zirh);
//   artilleriya > og'ir/turret (13000 masofa > T2 turret 9000; T2 ni ~100 s da yolg'iz yiqitadi);
//   vertolyot > quruqlik birliklari (binolarga vsBuilding 60 — bazani yolg'iz yiqita olmaydi);
//   zenit/qiruvchi > havo; bombardimonchi > binolar (vsBuilding 400).
//   himoya (mudofaa ustunligi): turret (350, 40 dps, hp 1300/zirh 6) 2 yengil tankni (340) yengadi,
//   1 og'ir tankni ushlab turadi; T2 turret (+500) og'ir tankni bemalol yengadi.
//   zenit (300, 52 dps flak, hp 1100/zirh 5) x2 + HQ (36 dps) 5 vertolyotni (1900) qaytaradi;
//   vertolyot 24 zarba (binoga 14) — zirhli binolarga sekin; bazani yiqitish uchun bombardimonchi kerak.
const BUILDINGS: EntityDef[] = [
  def({
    id: 'hq', name: 'Shtab', desc: "Bosh qarorgoh. Quruvchi chiqaradi, daromad beradi. Quruvchi ham, quruvchi chiqaradigan bino ham qolmasa — mag'lubiyat.",
    category: 'building', hp: 4500, cost: 0, buildTime: 1, size: 3, income: 10, armor: 4, sight: 10000,
    weapon: W({ range: 6500, damage: 14, cooldown: 7, projectile: 'bullet', targetsAir: true, barrels: [-94, 94] }),
    builds: ['builder', 'hq_t2'], isCommander: true,
  }),
  def({
    id: 'hq_t2', name: 'Shtab T2', desc: "Mustahkamlangan shtab: qalin zirh, kuchli qurol, ko'proq daromad.",
    category: 'building', hp: 7000, cost: 1200, buildTime: 450, size: 3, income: 18, armor: 7, sight: 11000, hotkey: 'u',
    weapon: W({ range: 7500, damage: 17, cooldown: 5, projectile: 'shell', speed: 600, splash: 300, targetsAir: true, barrels: [-113, 113] }),
    builds: ['builder', 'hq_t3'], isCommander: true, upgradeFrom: 'hq', requires: 'factory_land',
  }),
  def({
    id: 'hq_t3', name: "Qo'mondonlik qal'asi", desc: "Eng yuqori darajadagi shtab: qal'a zirhi, og'ir to'plar, katta daromad. Yo'qotilsa — mag'lubiyat.",
    category: 'building', hp: 10000, cost: 2200, buildTime: 600, size: 3, income: 28, armor: 10, sight: 12000, hotkey: 'u',
    weapon: W({ range: 8500, damage: 27, cooldown: 5, projectile: 'shell', speed: 650, splash: 450, targetsAir: true, barrels: [-141, 141] }),
    builds: ['builder'], isCommander: true, upgradeFrom: 'hq_t2', requires: 'lab',
  }),
  def({
    id: 'extractor', name: 'Ekstraktor', desc: "Resurs nuqtasi ustiga quriladi. Doimiy daromad. T2 va T3 ga yangilash mumkin.",
    category: 'building', hp: 700, cost: 250, buildTime: 160, size: 1, income: 8, armor: 2, onResource: true, hotkey: 'e',
    builds: ['extractor_t2'],
  }),
  def({
    id: 'extractor_t2', name: 'Ekstraktor T2', desc: "Yangilangan ekstraktor: ko'proq daromad, qalinroq zirh.",
    category: 'building', hp: 1100, cost: 450, buildTime: 300, size: 1, income: 14, armor: 4, onResource: true, hotkey: 'u',
    upgradeFrom: 'extractor', builds: ['extractor_t3'],
  }),
  def({
    id: 'extractor_t3', name: 'Ekstraktor T3', desc: "Eng yuqori darajadagi ekstraktor: maksimal daromad, mustahkam korpus. Tajriba markazi kerak.",
    category: 'building', hp: 1600, cost: 650, buildTime: 380, size: 1, income: 20, armor: 6, onResource: true, hotkey: 'u',
    upgradeFrom: 'extractor_t2', requires: 'lab',
  }),
  def({
    id: 'factory_land', name: 'Quruqlik zavodi', desc: 'Tank va mashinalar ishlab chiqaradi.',
    category: 'building', hp: 1800, cost: 400, buildTime: 260, size: 3, armor: 3, hotkey: 'f',
    builds: ['builder', 'scout', 'light_tank', 'heavy_tank', 'artillery', 'aa_truck', 'hover', 'factory_land_t2'],
  }),
  def({
    id: 'factory_land_t2', name: 'Quruqlik zavodi T2', desc: "Yangilangan zavod: olovli va lazer tanklar ochiladi. Oldingi texnika ham chiqariladi.",
    category: 'building', hp: 2600, cost: 800, buildTime: 380, size: 3, armor: 5, hotkey: 'u',
    builds: ['builder', 'scout', 'light_tank', 'heavy_tank', 'artillery', 'aa_truck', 'hover', 'flame_tank', 'laser_tank', 'pd_tank', 'factory_land_t3'],
    upgradeFrom: 'factory_land',
  }),
  def({
    id: 'factory_land_t3', name: 'Quruqlik zavodi T3', desc: "Eng yuqori darajadagi zavod: raketa tanki va Mamont ochiladi. Tajriba markazi kerak.",
    category: 'building', hp: 3600, cost: 1400, buildTime: 480, size: 3, armor: 7, hotkey: 'u',
    builds: ['builder', 'scout', 'light_tank', 'heavy_tank', 'artillery', 'aa_truck', 'hover', 'flame_tank', 'laser_tank', 'pd_tank', 'missile_tank', 'mammoth'],
    upgradeFrom: 'factory_land_t2', requires: 'lab',
  }),
  def({
    id: 'shipyard', name: 'Kema zavodi', desc: "Suvga, qirg'oq yonida quriladi. Patrul kateri va fregat chiqaradi; yangilanadi.",
    category: 'building', hp: 1700, cost: 450, buildTime: 280, size: 3, armor: 3, hotkey: 'v', onWater: true, requires: 'factory_land',
    builds: ['patrol_boat', 'frigate', 'shipyard_t2'],
  }),
  def({
    id: 'shipyard_t2', name: 'Kema zavodi T2', desc: "Yangilangan kema zavodi: esminets ochiladi. Oldingi kemalar ham chiqariladi.",
    category: 'building', hp: 2500, cost: 800, buildTime: 380, size: 3, armor: 5, hotkey: 'u', onWater: true,
    builds: ['patrol_boat', 'frigate', 'destroyer', 'shipyard_t3'], upgradeFrom: 'shipyard',
  }),
  def({
    id: 'shipyard_t3', name: 'Kema zavodi T3', desc: "Eng yuqori darajadagi kema zavodi: linkor va raketa kreyseri. Tajriba markazi kerak.",
    category: 'building', hp: 3400, cost: 1400, buildTime: 480, size: 3, armor: 7, hotkey: 'u', onWater: true,
    builds: ['patrol_boat', 'frigate', 'destroyer', 'missile_cruiser', 'battleship'], upgradeFrom: 'shipyard_t2', requires: 'lab',
  }),
  def({
    id: 'factory_air', name: 'Aerodrom', desc: 'Vertolyot va samolyotlar.',
    category: 'building', hp: 1500, cost: 700, buildTime: 340, size: 3, armor: 3, hotkey: 'a',
    builds: ['drone', 'gunship', 'bomber', 'interceptor', 'transport', 'factory_air_t2'], requires: 'factory_land',
  }),
  def({
    id: 'factory_air_t2', name: 'Aerodrom T2', desc: "Yangilangan aerodrom: og'ir vertolyot ochiladi.",
    category: 'building', hp: 2300, cost: 900, buildTime: 400, size: 3, armor: 5, hotkey: 'u',
    builds: ['drone', 'gunship', 'bomber', 'interceptor', 'transport', 'heavy_gunship', 'factory_air_t3'],
    upgradeFrom: 'factory_air',
  }),
  def({
    id: 'factory_air_t3', name: 'Aerodrom T3', desc: "Eng yuqori darajadagi aerodrom: strategik bombardimonchi ochiladi. Tajriba markazi kerak.",
    category: 'building', hp: 3200, cost: 1500, buildTime: 500, size: 3, armor: 7, hotkey: 'u',
    builds: ['drone', 'gunship', 'bomber', 'interceptor', 'transport', 'heavy_gunship', 'heavy_bomber'],
    upgradeFrom: 'factory_air_t2', requires: 'lab',
  }),
  def({
    id: 'lab', name: 'Tajriba markazi', desc: "Texnologiya markazi: barcha T3 yangilanishlarini ochadi va Titan quradi.",
    category: 'building', hp: 1400, cost: 1200, buildTime: 420, size: 2, armor: 3, hotkey: 'l',
    builds: ['titan'], requires: 'factory_land',
  }),
  def({
    id: 'repair_bay', name: "Ta'mirlash maskani", desc: "Atrofdagi o'z birliklarini ta'mirlaydi (bepul, bir vaqtda 4 tagacha).",
    category: 'building', hp: 1000, cost: 350, buildTime: 180, size: 2, armor: 3, hotkey: 'r',
    healRange: 4000, healRate: 3, requires: 'factory_land', builds: ['repair_bay_t2'],
  }),
  def({
    id: 'repair_bay_t2', name: "Ta'mirlash maskani T2", desc: "Kattaroq radius, tezroq ta'mirlash, bir vaqtda 6 tagacha birlik.",
    category: 'building', hp: 1600, cost: 400, buildTime: 240, size: 2, armor: 5, hotkey: 'u',
    healRange: 5500, healRate: 5, healTargets: 6, upgradeFrom: 'repair_bay', requires: 'factory_land', builds: ['repair_bay_t3'],
  }),
  def({
    id: 'repair_bay_t3', name: "Ta'mirlash maskani T3", desc: "Eng katta radius va tezlik, bir vaqtda 10 tagacha birlik. Tajriba markazi kerak.",
    category: 'building', hp: 2400, cost: 650, buildTime: 320, size: 2, armor: 7, hotkey: 'u',
    healRange: 7000, healRate: 8, healTargets: 10, upgradeFrom: 'repair_bay_t2', requires: 'lab',
  }),
  def({
    id: 'turret', name: 'Turret', desc: "Quruqlikdagi nishonlarga qarshi himoya. Artilleriya undan uzoqroq otadi. Og'ir turretga yangilash mumkin.",
    category: 'building', hp: 1300, cost: 350, buildTime: 170, size: 1, armor: 6, hotkey: 't',
    weapon: W({ range: 7000, damage: 40, cooldown: 20, projectile: 'shell', speed: 500 }),
    builds: ['turret_t2'],
  }),
  def({
    id: 'turret_t2', name: "Og'ir turret", desc: "Yangilangan turret: qalin zirh, uzoqroq masofa, portlovchi snaryad. Og'ir tanklarni yengadi; artilleriya baribir uzoqroq otadi.",
    category: 'building', hp: 2600, cost: 500, buildTime: 260, size: 1, armor: 10, hotkey: 'u',
    weapon: W({ range: 9000, damage: 43, cooldown: 14, projectile: 'shell', speed: 550, splash: 600, barrels: [-81, 81] }),
    upgradeFrom: 'turret', requires: 'factory_land', builds: ['turret_t3'],
  }),
  def({
    id: 'turret_t3', name: "Qal'a turreti", desc: "Eng kuchli yer mudofaasi: juda qalin zirh, og'ir portlovchi snaryad. Artilleriya baribir uzoqroq otadi. Tajriba markazi kerak.",
    category: 'building', hp: 3800, cost: 700, buildTime: 340, size: 1, armor: 13, hotkey: 'u',
    weapon: W({ range: 10000, damage: 47, cooldown: 10, projectile: 'shell', speed: 600, splash: 800, barrels: [0, -125, 125] }),
    upgradeFrom: 'turret_t2', requires: 'lab',
  }),
  def({
    id: 'aa_turret', name: 'Zenit turreti', desc: "Havodagi nishonlarga qarshi. Og'ir zenitga yangilash mumkin.",
    category: 'building', hp: 1100, cost: 300, buildTime: 150, size: 1, armor: 5, hotkey: 'z',
    weapon: W({ range: 9500, damage: 15, cooldown: 5, projectile: 'flak', speed: 700, splash: 500, targetsGround: false, targetsAir: true, barrels: [-119, 119] }),
    builds: ['aa_turret_t2'],
  }),
  def({
    id: 'aa_turret_t2', name: "Og'ir zenit", desc: "Yangilangan zenit: katta masofa, kuchli flak. Havo hujumlarini to'xtatadi.",
    category: 'building', hp: 2000, cost: 450, buildTime: 240, size: 1, armor: 8, hotkey: 'u',
    weapon: W({ range: 11000, damage: 15, cooldown: 3, projectile: 'flak', speed: 800, splash: 700, targetsGround: false, targetsAir: true, barrels: [-75, 175, 75, -175] }),
    upgradeFrom: 'aa_turret', requires: 'factory_land', builds: ['aa_turret_t3'],
  }),
  def({
    id: 'aa_turret_t3', name: 'Zenit qalqoni', desc: "Eng kuchli havo mudofaasi: juda uzoq masofa, kuchli flak. Tajriba markazi kerak.",
    category: 'building', hp: 2800, cost: 650, buildTime: 320, size: 1, armor: 10, hotkey: 'u',
    weapon: W({ range: 12500, damage: 16, cooldown: 2, projectile: 'flak', speed: 900, splash: 900, targetsGround: false, targetsAir: true, barrels: [-50, 150, 50, -150] }),
    upgradeFrom: 'aa_turret_t2', requires: 'lab',
  }),
  def({
    id: 'mint', name: 'Kredit zavodi', desc: "Faqat pul ishlab chiqaradi. Istalgan joyga quriladi; qimmat, lekin resurs nuqtasi kerak emas.",
    category: 'building', hp: 1600, cost: 900, buildTime: 400, size: 2, income: 12, armor: 4, hotkey: 'm',
    builds: ['mint_t2'], requires: 'factory_land',
  }),
  def({
    id: 'mint_t2', name: 'Kredit zavodi T2', desc: "Yangilangan kredit zavodi: ikki barobar daromad.",
    category: 'building', hp: 2200, cost: 700, buildTime: 450, size: 2, income: 24, armor: 5, hotkey: 'u',
    upgradeFrom: 'mint', requires: 'factory_land', builds: ['mint_t3'],
  }),
  def({
    id: 'mint_t3', name: 'Kredit zavodi T3', desc: "Eng yuqori darajadagi kredit zavodi: katta daromad. Tajriba markazi kerak.",
    category: 'building', hp: 3000, cost: 1100, buildTime: 520, size: 2, income: 38, armor: 6, hotkey: 'u',
    upgradeFrom: 'mint_t2', requires: 'lab',
  }),
  def({
    id: 'laser_turret', name: 'Lazer turret', desc: "Lazer qalqon: dushman snaryadlari, raketalari va atom raketasini havoda urib tushiradi. Ob'ektlarga otmaydi.",
    category: 'building', hp: 1200, cost: 450, buildTime: 200, size: 1, armor: 6, hotkey: 'd', requires: 'factory_land',
    weapon: W({ range: 8000, damage: 40, cooldown: 5, projectile: 'laser', targetsGround: false, intercept: true }),
  }),
  def({
    id: 'nuke_silo', name: 'Atom stansiyasi', desc: "Atom raketalarini ishlab chiqaradi (3 tagacha zaxira). Raketa xaritaning istalgan nuqtasiga uchiriladi; lazer turretlar uni urib tushirishi mumkin.",
    category: 'building', hp: 3000, cost: 2000, buildTime: 600, size: 3, armor: 6, hotkey: 'n', requires: 'lab',
    builds: ['nuke'], stockMax: 3,
  }),
  def({
    id: 'anti_nuke', name: 'Atomga qarshi mudofaa',
    desc: "Tutuvchi raketalar ishlab chiqaradi (2 tagacha zaxira). Himoya hududiga tushadigan dushman atom raketasini avtomatik urib tushiradi: bitta raketa — bitta atom.",
    category: 'building', hp: 2400, cost: 1200, buildTime: 450, size: 2, armor: 6, hotkey: 'k', requires: 'lab',
    builds: ['anti_missile'], stockMax: 2,
    weapon: W({ range: 16000, damage: 0, cooldown: 20, projectile: 'antinuke', speed: 480, targetsGround: false, antiNuke: true }),
  }),
  def({
    id: 'wall', name: 'Devor', desc: "Arzon to'siq.",
    category: 'building', hp: 600, cost: 25, buildTime: 30, size: 1, armor: 8, hotkey: 'w', sight: 2000,
  }),
];

// -------------------------------------------------------------------- birliklar
const UNITS: EntityDef[] = [
  def({
    id: 'builder', name: 'Quruvchi', desc: "Binolar quradi va ta'mirlaydi.",
    category: 'unit', hp: 300, cost: 150, buildTime: 120, speed: 80, radius: 380, hotkey: 'b',
    buildPower: 1, builds: ['extractor', 'factory_land', 'factory_air', 'lab', 'repair_bay', 'mint', 'turret', 'aa_turret', 'laser_turret', 'nuke_silo', 'anti_nuke', 'shipyard', 'wall'],
  }),
  def({
    id: 'scout', name: 'Razvedka', desc: "Tez va arzon, uzoqni ko'radi: razvedka, ekstraktor va quruvchilarga hujum uchun. Zirhga ojiz.",
    category: 'unit', hp: 120, cost: 80, buildTime: 50, speed: 165, radius: 280, sight: 11000, hotkey: 'q',
    weapon: W({ range: 4500, damage: 6, cooldown: 8 }),
  }),
  def({
    id: 'light_tank', name: 'Yengil tank', desc: "Tez, arzon, yuqori dps. Artilleriya va zenitni ezadi; og'ir zirhga qiynaladi.",
    category: 'unit', hp: 350, cost: 170, buildTime: 90, speed: 95, radius: 330, armor: 2, hotkey: 'w',
    weapon: W({ range: 5500, damage: 17, cooldown: 12, projectile: 'shell', speed: 520 }),
  }),
  def({
    id: 'heavy_tank', name: "Og'ir tank", desc: "Qalin zirh: mayda o'qlar (razvedka, hovercraft) kam ta'sir qiladi; qo'sh to'p. Sekin, qimmat.",
    category: 'unit', hp: 850, cost: 380, buildTime: 180, speed: 62, radius: 430, armor: 5, hotkey: 'e',
    weapon: W({ range: 5500, damage: 24, cooldown: 13, projectile: 'shell', speed: 480, splash: 300, barrels: [-75, 75] }),
  }),
  def({
    id: 'artillery', name: 'Artilleriya', desc: "Turretlardan uzoqroq otadi, katta zarba zirhni teshadi. Yaqindan ojiz.",
    category: 'unit', hp: 220, cost: 360, buildTime: 170, speed: 55, radius: 380, hotkey: 'r', sight: 9000,
    weapon: W({ range: 13000, minRange: 3500, damage: 50, cooldown: 60, projectile: 'shell', speed: 260, splash: 850, vsBuilding: 180 }),
  }),
  def({
    id: 'aa_truck', name: 'Zenit mashinasi', desc: "Havo nishonlariga qarshi: ikki raketa blokidan navbat bilan otadi.",
    category: 'unit', hp: 260, cost: 200, buildTime: 100, speed: 85, radius: 330, armor: 1, hotkey: 't',
    weapon: W({ range: 8500, damage: 14, cooldown: 5, projectile: 'missile', speed: 600, targetsGround: false, targetsAir: true, barrels: [-86, 86] }),
  }),
  // ---- kemalar (faqat suvda yuradi)
  def({
    id: 'patrol_boat', name: 'Patrul kateri', desc: "Tez va arzon: pulemyot, qirg'oqdagi yengil nishonlar va boshqa kateralarga qarshi.",
    category: 'unit', hp: 420, cost: 200, buildTime: 130, speed: 120, radius: 420, armor: 2, move: 'water', hotkey: 'q', sight: 8000,
    weapon: W({ range: 5500, damage: 10, cooldown: 5 }),
  }),
  def({
    id: 'frigate', name: 'Fregat', desc: "Raketalar: suv, quruqlik va havodagi nishonlarga. Flotni samolyotlardan himoya qiladi.",
    category: 'unit', hp: 900, cost: 420, buildTime: 220, speed: 85, radius: 520, armor: 4, move: 'water', hotkey: 'w', sight: 9000,
    weapon: W({ range: 8000, damage: 15, cooldown: 8, projectile: 'missile', speed: 600, targetsAir: true, barrels: [-120, 120] }),
  }),
  def({
    id: 'destroyer', name: 'Esminets', desc: "Og'ir zirhli kema, ikki stvolli to'p: kemalar va qirg'oq mudofaasini yanchadi.",
    category: 'unit', hp: 2000, cost: 760, buildTime: 330, speed: 70, radius: 620, armor: 8, move: 'water', hotkey: 'e', sight: 9000,
    weapon: W({ range: 7500, damage: 55, cooldown: 20, projectile: 'shell', speed: 380, splash: 250, barrels: [-130, 130] }),
  }),
  def({
    id: 'missile_cruiser', name: 'Raketa kreyseri', desc: "Uzoq masofali raketa zalpi: quruqlik, suv va havo nishonlari. Yaqin jangda zaif.",
    category: 'unit', hp: 2300, cost: 1150, buildTime: 460, speed: 60, radius: 680, armor: 6, move: 'water', hotkey: 't', sight: 10000,
    weapon: W({ range: 11500, minRange: 2000, damage: 30, cooldown: 16, projectile: 'missile', speed: 540, splash: 400, targetsAir: true, vsBuilding: 120, barrels: [-170, 0, 170] }),
  }),
  def({
    id: 'battleship', name: 'Linkor', desc: "Suzuvchi qal'a: juda uzoqqa otadigan uch stvolli to'p, qalin zirh. Qirg'oqdagi bazalarni vayron qiladi.",
    category: 'unit', hp: 5200, cost: 1800, buildTime: 620, speed: 42, radius: 780, armor: 13, move: 'water', hotkey: 'r', sight: 10000,
    weapon: W({ range: 13500, minRange: 2500, damage: 110, cooldown: 48, projectile: 'shell', speed: 320, splash: 650, vsBuilding: 160, barrels: [-190, 0, 190] }),
  }),
  def({
    id: 'hover', name: 'Hovercraft', desc: "Suv va quruqlikda yuradi.",
    category: 'unit', hp: 230, cost: 180, buildTime: 90, speed: 115, radius: 330, armor: 1, move: 'hover', hotkey: 'h',
    weapon: W({ range: 5000, damage: 12, cooldown: 9 }),
  }),
  def({
    id: 'gunship', name: 'Vertolyot', desc: "Quruqlikdagi birliklarga hujum qiladi. Binolarga kuchsiz (bazaga bombardimonchi kerak).",
    category: 'unit', hp: 340, cost: 380, buildTime: 170, speed: 110, radius: 380, armor: 2, move: 'air', hotkey: 'g',
    weapon: W({ range: 5000, damage: 14, cooldown: 6, projectile: 'missile', speed: 550, vsBuilding: 60, barrels: [-250, 250] }),
  }),
  def({
    id: 'bomber', name: 'Bombardimonchi', desc: 'Binolarga katta zarar (x4). Birliklarga kuchsiz, himoyasiz.',
    category: 'unit', hp: 450, cost: 550, buildTime: 230, speed: 125, radius: 420, armor: 2, move: 'air', hotkey: 'b',
    weapon: W({ range: 1800, damage: 50, cooldown: 70, projectile: 'shell', speed: 300, splash: 1400, vsBuilding: 400 }),
  }),
  def({
    id: 'interceptor', name: 'Qiruvchi', desc: 'Faqat havodagi nishonlarga. Juda tez.',
    category: 'unit', hp: 240, cost: 300, buildTime: 130, speed: 190, radius: 330, move: 'air', hotkey: 'i',
    weapon: W({ range: 6000, damage: 24, cooldown: 10, projectile: 'missile', speed: 750, targetsGround: false, targetsAir: true }),
  }),
  // ---- T2/T3 zavod birliklari
  def({
    id: 'flame_tank', name: 'Olovli tank', desc: "Yaqin masofada olov purkaydi: yengil texnika va binolarni yoqib yuboradi. Og'ir zirhga ojiz, uzoqdan otuvchilarga zaif.",
    category: 'unit', hp: 620, cost: 300, buildTime: 140, speed: 82, radius: 360, armor: 3, hotkey: 'f',
    weapon: W({ range: 2800, damage: 11, cooldown: 3, projectile: 'flame', speed: 320, splash: 550, vsBuilding: 150 }),
  }),
  def({
    id: 'laser_tank', name: 'Lazer tank', desc: "Uzoqdan bir zumda uriladigan lazer: kuchli zarba zirhni teshadi, havodagi nishonlarga ham otadi.",
    category: 'unit', hp: 520, cost: 420, buildTime: 170, speed: 88, radius: 360, armor: 3, hotkey: 'l',
    weapon: W({ range: 7000, damage: 72, cooldown: 24, projectile: 'laser', targetsAir: true }),
  }),
  def({
    id: 'missile_tank', name: 'Raketa tanki', desc: "Uzoq masofali raketalar: yer va havo nishonlariga. Yaqin jangda zaif.",
    category: 'unit', hp: 640, cost: 560, buildTime: 220, speed: 70, radius: 400, armor: 3, hotkey: 'm', sight: 11500,
    weapon: W({ range: 10500, minRange: 2000, damage: 25, cooldown: 13, projectile: 'missile', speed: 520, splash: 500, targetsAir: true, barrels: [0, -113, 113] }),
  }),
  def({
    id: 'mammoth', name: 'Mamont', desc: "Eng og'ir tank: qo'sh to'p, juda qalin zirh. Sekin va qimmat.",
    category: 'unit', hp: 2300, cost: 950, buildTime: 360, speed: 48, radius: 560, armor: 9, hotkey: 'x',
    weapon: W({ range: 6500, damage: 50, cooldown: 12, projectile: 'shell', speed: 500, splash: 450, barrels: [-100, 100] }),
  }),
  def({
    id: 'heavy_gunship', name: "Og'ir vertolyot", desc: "Qalin zirhli hujum vertolyoti: yer nishonlarini raketalar bilan yo'q qiladi.",
    category: 'unit', hp: 820, cost: 650, buildTime: 260, speed: 95, radius: 440, armor: 4, move: 'air', hotkey: 'h',
    weapon: W({ range: 6000, damage: 23, cooldown: 7, projectile: 'missile', speed: 600, splash: 300, vsBuilding: 60, barrels: [-359, 359] }),
  }),
  def({
    id: 'heavy_bomber', name: 'Strategik bombardimonchi', desc: "Bazalarni vayron qiladi: juda katta bomba yuki. Birliklarga kuchsiz, qiruvchilardan himoya kerak.",
    category: 'unit', hp: 1300, cost: 1100, buildTime: 400, speed: 105, radius: 520, armor: 6, move: 'air', hotkey: 'n',
    weapon: W({ range: 2200, damage: 140, cooldown: 90, projectile: 'shell', speed: 320, splash: 1800, vsBuilding: 400 }),
  }),
  def({
    id: 'pd_tank', name: 'Lazer qalqon tanki', desc: "Qo'shin bilan yuradigan lazer qalqon: atrofga uchib kelgan snaryad va raketalarni urib tushiradi. O'zi hujum qilmaydi.",
    category: 'unit', hp: 480, cost: 380, buildTime: 160, speed: 80, radius: 360, armor: 3, hotkey: 'k',
    weapon: W({ range: 5500, damage: 40, cooldown: 7, projectile: 'laser', targetsGround: false, intercept: true }),
  }),
  def({
    id: 'drone', name: 'Razvedka droni', desc: "Arzon, juda tez uchuvchi dron: uzoqni ko'radi. Qurolsiz — razvedka uchun.",
    category: 'unit', hp: 90, cost: 100, buildTime: 60, speed: 175, radius: 240, move: 'air', sight: 13000, hotkey: 'd',
  }),
  def({
    id: 'transport', name: 'Yuk samolyoti', desc: "Ichiga 8 o'ringacha yer texnikasini oladi (yengil — 1, og'ir — 2, Mamont — 3). Qurolsiz; urib tushirilsa yuk ham halok bo'ladi.",
    category: 'unit', hp: 950, cost: 450, buildTime: 200, speed: 120, radius: 520, armor: 3, move: 'air', sight: 9000, hotkey: 'y',
    capacity: 8,
  }),
  def({
    id: 'titan', name: 'Titan', desc: "Eksperimental yuruvchi: qo'sh lazer, yer va havo nishonlariga. Juda qimmat, juda kuchli.",
    category: 'unit', hp: 5200, cost: 3500, buildTime: 900, speed: 40, radius: 800, armor: 12, hotkey: 'x', sight: 11000,
    weapon: W({ range: 9000, damage: 63, cooldown: 15, projectile: 'laser', targetsAir: true, barrels: [-156, 156] }),
  }),
];

// --------------------------------------------------------------- raketalar (zaxira)
// hp — uchib ketayotgan raketaning "joni" (lazer qalqon shuni kamaytiradi). weapon — portlash.
const MISSILES: EntityDef[] = [
  def({
    id: 'nuke', name: 'Atom raketa', desc: "Juda katta radiusdagi portlash: bazani bir zarbada vayron qiladi. Atom stansiyasidan istalgan nuqtaga uchiriladi.",
    // hp: bitta lazer turret yaqinlashib kelayotgan raketaga ~450 zarar ulguradi — 3 tasi kerak
    category: 'missile', hp: 1200, cost: 1500, buildTime: 1200, hotkey: 'n',
    weapon: W({ range: 0, damage: 5000, cooldown: 0, projectile: 'nuke', speed: 140, splash: 6000, targetsAir: true }),
  }),
  def({
    id: 'anti_missile', name: 'Tutuvchi raketa', desc: "Atomga qarshi mudofaaning zaxirasi: himoya hududiga kelgan dushman atom raketasini avtomatik quvib, havoda yo'q qiladi.",
    category: 'missile', hp: 1, cost: 600, buildTime: 500, hotkey: 'a',
  }),
];

export const DEFS: Record<string, EntityDef> = {};
for (const d of [...BUILDINGS, ...UNITS, ...MISSILES]) DEFS[d.id] = d;

export const BUILDING_IDS = BUILDINGS.map((d) => d.id);
export const UNIT_IDS = UNITS.map((d) => d.id);

export function getDef(id: string): EntityDef {
  const d = DEFS[id];
  if (!d) throw new Error(`Noma'lum ta'rif: ${id}`);
  return d;
}

/** Eski nom bilan moslik. */
export const UNIT_DEFS = DEFS;
