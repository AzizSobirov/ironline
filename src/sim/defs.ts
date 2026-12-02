// Ma'lumotga asoslangan birlik/bino ta'riflari. Keyinchalik mod tizimi shu jadvalni
// JSON fayllardan to'ldiradi — sim kodiga tegmasdan.
// Barcha qiymatlar butun sonlar: masofa milli-tile (1 tile = 1000), vaqt tik (1 tik = 50 ms, 20 tik = 1 s).

export type MoveType = 'land' | 'hover' | 'air' | 'water' | 'none'; // 'none' = bino
export type ProjectileKind = 'bullet' | 'shell' | 'missile' | 'laser' | 'flak';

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
}

export interface EntityDef {
  id: string;
  name: string;
  desc: string;
  category: 'unit' | 'building';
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
  return {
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
    healRange: 0,
    healRate: 0,
    isCommander: false,
    hotkey: '',
    ...d,
  };
}

// --------------------------------------------------------------------- binolar
// Balans eslatmasi (dps = damage * 20 / cooldown):
//   iqtisod: HQ 10/s, ekstraktor 8/s, ekstraktor T2 14/s. Bir zavod ~30-35 kredit/s sarflaydi.
//   tosh-qaychi-qog'oz: yengil tank > artilleriya/zenit/razvedka; og'ir tank > yengil (zirh);
//   artilleriya > og'ir/turret (uzoqdan, katta zarba); vertolyot > quruqlik; zenit/qiruvchi > havo;
//   bombardimonchi > binolar (vsBuilding).
const BUILDINGS: EntityDef[] = [
  def({
    id: 'hq', name: 'Shtab', desc: "Bosh qarorgoh. Quruvchi chiqaradi, daromad beradi. Yo'qotilsa — mag'lubiyat.",
    category: 'building', hp: 4500, cost: 0, buildTime: 1, size: 3, income: 10, armor: 4, sight: 10000,
    weapon: W({ range: 6500, damage: 16, cooldown: 18, projectile: 'bullet', targetsAir: true }),
    builds: ['builder'], isCommander: true,
  }),
  def({
    id: 'extractor', name: 'Ekstraktor', desc: "Resurs nuqtasi ustiga quriladi. Doimiy daromad. T2 ga yangilash mumkin.",
    category: 'building', hp: 700, cost: 250, buildTime: 160, size: 1, income: 8, armor: 2, onResource: true, hotkey: 'e',
    builds: ['extractor_t2'],
  }),
  def({
    id: 'extractor_t2', name: 'Ekstraktor T2', desc: "Yangilangan ekstraktor: ko'proq daromad, qalinroq zirh.",
    category: 'building', hp: 1100, cost: 450, buildTime: 300, size: 1, income: 14, armor: 4, onResource: true, hotkey: 'u',
    upgradeFrom: 'extractor',
  }),
  def({
    id: 'factory_land', name: 'Quruqlik zavodi', desc: 'Tank va mashinalar ishlab chiqaradi.',
    category: 'building', hp: 1800, cost: 400, buildTime: 260, size: 3, armor: 3, hotkey: 'f',
    builds: ['builder', 'scout', 'light_tank', 'heavy_tank', 'artillery', 'aa_truck', 'hover'],
  }),
  def({
    id: 'factory_air', name: 'Aerodrom', desc: 'Vertolyot va samolyotlar.',
    category: 'building', hp: 1500, cost: 700, buildTime: 340, size: 3, armor: 3, hotkey: 'a',
    builds: ['gunship', 'bomber', 'interceptor'], requires: 'factory_land',
  }),
  def({
    id: 'lab', name: 'Tajriba markazi', desc: "Og'ir texnika uchun texnologiya. Titan qurishga ruxsat beradi.",
    category: 'building', hp: 1400, cost: 1200, buildTime: 420, size: 2, armor: 3, hotkey: 'l',
    builds: ['titan'], requires: 'factory_land',
  }),
  def({
    id: 'repair_bay', name: "Ta'mirlash maskani", desc: "Atrofdagi o'z birliklarini ta'mirlaydi (bepul, bir vaqtda 4 tagacha).",
    category: 'building', hp: 1000, cost: 350, buildTime: 180, size: 2, armor: 3, hotkey: 'r',
    healRange: 4000, healRate: 3, requires: 'factory_land',
  }),
  def({
    id: 'turret', name: 'Turret', desc: 'Quruqlikdagi nishonlarga qarshi himoya. Artilleriya undan uzoqroq otadi.',
    category: 'building', hp: 850, cost: 350, buildTime: 170, size: 1, armor: 4, hotkey: 't',
    weapon: W({ range: 6500, damage: 30, cooldown: 22, projectile: 'shell', speed: 450 }),
  }),
  def({
    id: 'aa_turret', name: 'Zenit turreti', desc: 'Havodagi nishonlarga qarshi.',
    category: 'building', hp: 700, cost: 300, buildTime: 150, size: 1, armor: 3, hotkey: 'z',
    weapon: W({ range: 9000, damage: 22, cooldown: 10, projectile: 'flak', speed: 650, splash: 600, targetsGround: false, targetsAir: true }),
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
    buildPower: 1, builds: ['extractor', 'factory_land', 'factory_air', 'lab', 'repair_bay', 'turret', 'aa_turret', 'wall'],
  }),
  def({
    id: 'scout', name: 'Razvedka', desc: "Tez va arzon: ekstraktor va quruvchilarni ta'qib qiladi. Zirhga ojiz.",
    category: 'unit', hp: 120, cost: 80, buildTime: 50, speed: 165, radius: 280, sight: 11000, hotkey: 'q',
    weapon: W({ range: 4500, damage: 6, cooldown: 8 }),
  }),
  def({
    id: 'light_tank', name: 'Yengil tank', desc: "Tez, arzon, yuqori dps. Artilleriya va zenitni ezadi; og'ir zirhga qiynaladi.",
    category: 'unit', hp: 350, cost: 170, buildTime: 90, speed: 95, radius: 330, armor: 2, hotkey: 'w',
    weapon: W({ range: 5500, damage: 17, cooldown: 12, projectile: 'shell', speed: 520 }),
  }),
  def({
    id: 'heavy_tank', name: "Og'ir tank", desc: "Qalin zirh: yengil qurollar deyarli o'tmaydi. Sekin, qimmat.",
    category: 'unit', hp: 850, cost: 380, buildTime: 180, speed: 62, radius: 430, armor: 5, hotkey: 'e',
    weapon: W({ range: 5500, damage: 44, cooldown: 26, projectile: 'shell', speed: 480, splash: 300 }),
  }),
  def({
    id: 'artillery', name: 'Artilleriya', desc: "Turretlardan uzoqroq otadi, katta zarba zirhni teshadi. Yaqindan ojiz.",
    category: 'unit', hp: 220, cost: 360, buildTime: 170, speed: 55, radius: 380, hotkey: 'r', sight: 9000,
    weapon: W({ range: 13000, minRange: 3500, damage: 50, cooldown: 60, projectile: 'shell', speed: 260, splash: 850, vsBuilding: 180 }),
  }),
  def({
    id: 'aa_truck', name: 'Zenit mashinasi', desc: 'Havo nishonlariga qarshi.',
    category: 'unit', hp: 260, cost: 200, buildTime: 100, speed: 85, radius: 330, armor: 1, hotkey: 't',
    weapon: W({ range: 8500, damage: 20, cooldown: 9, projectile: 'missile', speed: 600, targetsGround: false, targetsAir: true }),
  }),
  def({
    id: 'hover', name: 'Hovercraft', desc: "Suv va quruqlikda yuradi.",
    category: 'unit', hp: 230, cost: 180, buildTime: 90, speed: 115, radius: 330, armor: 1, move: 'hover', hotkey: 'h',
    weapon: W({ range: 5000, damage: 12, cooldown: 9 }),
  }),
  def({
    id: 'gunship', name: 'Vertolyot', desc: 'Quruqlikdagi nishonlarga hujum qiladi.',
    category: 'unit', hp: 340, cost: 380, buildTime: 170, speed: 110, radius: 380, armor: 2, move: 'air', hotkey: 'g',
    weapon: W({ range: 5000, damage: 16, cooldown: 8, projectile: 'missile', speed: 550 }),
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
  def({
    id: 'titan', name: 'Titan', desc: "Eksperimental yuruvchi. Juda qimmat, juda kuchli.",
    category: 'unit', hp: 5200, cost: 3500, buildTime: 900, speed: 40, radius: 800, armor: 12, hotkey: 'x', sight: 11000,
    weapon: W({ range: 9000, damage: 120, cooldown: 30, projectile: 'laser', targetsAir: true }),
  }),
];

export const DEFS: Record<string, EntityDef> = {};
for (const d of [...BUILDINGS, ...UNITS]) DEFS[d.id] = d;

export const BUILDING_IDS = BUILDINGS.map((d) => d.id);
export const UNIT_IDS = UNITS.map((d) => d.id);

export function getDef(id: string): EntityDef {
  const d = DEFS[id];
  if (!d) throw new Error(`Noma'lum ta'rif: ${id}`);
  return d;
}

/** Eski nom bilan moslik. */
export const UNIT_DEFS = DEFS;
