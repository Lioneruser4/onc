// Economy, mining tools, swords, armor, stackable inventory, 20-slot chests, custom signs & clan flags

export type ToolTier = 0 | 1 | 2 | 3; // 0 = Starter/Wood, 1 = Iron, 2 = Gold, 3 = Diamond

export type ItemId =
  | 'silver'
  | 'gold'
  | 'clan_flag'
  | 'chest'
  | 'locked_door'
  | 'sign'
  | 'wheat'
  | 'carrot'
  | 'potato';

export interface ItemStack {
  itemId: ItemId;
  qty: number;
}

export interface ItemMeta {
  id: ItemId;
  name: string;
  sellPrice: number;
  maxStack: number;
  color: string;
  emoji: string;
}

export const ITEMS: Record<ItemId, ItemMeta> = {
  silver: { id: 'silver', name: 'Gümüş', sellPrice: 12, maxStack: 99, color: '#cbd5e1', emoji: 'Ag' },
  gold: { id: 'gold', name: 'Qızıl', sellPrice: 30, maxStack: 99, color: '#facc15', emoji: 'Au' },
  clan_flag: { id: 'clan_flag', name: 'Klan Bayrağı', sellPrice: 0, maxStack: 16, color: '#ef4444', emoji: '🚩' },
  chest: { id: 'chest', name: 'Sandıq', sellPrice: 0, maxStack: 16, color: '#b47b34', emoji: '📦' },
  locked_door: { id: 'locked_door', name: 'Kilitli Qapı', sellPrice: 0, maxStack: 16, color: '#64748b', emoji: '🔒' },
  sign: { id: 'sign', name: 'Tabela', sellPrice: 0, maxStack: 16, color: '#c79856', emoji: '🪧' },
  wheat: { id: 'wheat', name: 'Buğda', sellPrice: 18, maxStack: 99, color: '#d9b643', emoji: '🌾' },
  carrot: { id: 'carrot', name: 'Kök', sellPrice: 24, maxStack: 99, color: '#e8782a', emoji: '🥕' },
  potato: { id: 'potato', name: 'Kartof', sellPrice: 30, maxStack: 99, color: '#a78058', emoji: '🥔' },
};

export interface ShopProduct {
  id: string;
  kind: 'pickaxe' | 'sword' | 'armor' | 'item';
  tier?: ToolTier;
  itemId?: ItemId;
  qty?: number;
  name: string;
  desc: string;
  price: number;
  color: string;
}

// Ordered from cheap to expensive (Minecraft-like progression)
export const SHOP_CATALOG: ShopProduct[] = [
  { id: 'iron_pick', kind: 'pickaxe', tier: 1, name: 'Dəmir Kazma', desc: 'Daş və gümüş qırır', price: 40, color: '#cbd5e1' },
  { id: 'leather_armor', kind: 'armor', tier: 1, name: 'Dəri Zireh', desc: '-20% zərər azaldır', price: 50, color: '#a16207' },
  { id: 'iron_sword', kind: 'sword', tier: 1, name: 'Dəmir Qılınc', desc: '20 zərbə gücü', price: 60, color: '#e2e8f0' },
  { id: 'gold_pick', kind: 'pickaxe', tier: 2, name: 'Qızıl Kazma', desc: 'Sürətli + qızıl mədəni', price: 140, color: '#facc15' },
  { id: 'iron_armor', kind: 'armor', tier: 2, name: 'Dəmir Zireh', desc: '-40% zərər azaldır', price: 160, color: '#94a3b8' },
  { id: 'gold_sword', kind: 'sword', tier: 2, name: 'Qızıl Qılınc', desc: '32 güc • kilitli qapı qırır', price: 175, color: '#eab308' },
  { id: 'diamond_pick', kind: 'pickaxe', tier: 3, name: 'Almaz Kazma', desc: 'Ən sürətli qazma!', price: 320, color: '#38bdf8' },
  { id: 'diamond_armor', kind: 'armor', tier: 3, name: 'Almaz Zireh', desc: '-60% zərər azaldır', price: 360, color: '#22d3ee' },
  { id: 'diamond_sword', kind: 'sword', tier: 3, name: 'Almaz Qılınc', desc: '48 güc • qapını 3 zərbədə qırır', price: 380, color: '#0ea5e9' },
  { id: 'buy_chest', kind: 'item', itemId: 'chest', qty: 1, name: 'Sandıq (20 yer)', desc: 'Əşyaları qalıcı saxlayır', price: 25, color: '#b47b34' },
  { id: 'buy_door', kind: 'item', itemId: 'locked_door', qty: 1, name: 'Kilitli Qapı', desc: 'Bahalı qılıncla qırılır', price: 35, color: '#64748b' },
  { id: 'buy_sign', kind: 'item', itemId: 'sign', qty: 1, name: 'Tabela (Yazı)', desc: 'Girişə rəngli yazı qoy', price: 15, color: '#c79856' },
];

export interface PlayerEconomy {
  coins: number;
  pickaxeTier: ToolTier;
  swordTier: ToolTier;
  armorTier: ToolTier;
  bag: Record<ItemId, number>;
}

export const DEFAULT_ECONOMY: PlayerEconomy = {
  coins: 50, // Friendly starter purse so players can try the market right away!
  pickaxeTier: 0, // Starter wood pickaxe (cannot break stone!)
  swordTier: 0, // Starter wood axe (10 dmg)
  armorTier: 0,
  bag: {
    silver: 0,
    gold: 0,
    clan_flag: 0,
    chest: 1,
    locked_door: 1,
    sign: 1,
    wheat: 0,
    carrot: 0,
    potato: 0,
  },
};

export interface SignRecord {
  key: string; // "wx,wy,wz"
  wx: number;
  wy: number;
  wz: number;
  text: string;
  size: 'sm' | 'md' | 'lg';
  color: string;
  bgColor: string;
  ownerId: string;
}

export interface FlagRecord {
  key: string; // "wx,wy,wz"
  wx: number;
  wy: number;
  wz: number;
  clanName: string;
  color: string;
  ownerId: string;
}

export type ChestSlots = Array<ItemStack | null>; // Always length 20

export function createEmptyChest(): ChestSlots {
  return Array.from({ length: 20 }, () => null);
}

const ECON_KEY = 'craftworld_economy_v1';
const CHESTS_KEY = 'craftworld_chests_v1';
const SIGNS_KEY = 'craftworld_signs_v1';
const FLAGS_KEY = 'craftworld_flags_v1';

export function serializeEconomy(e: PlayerEconomy): string {
  return JSON.stringify({
    c: Math.max(0, Math.floor(e.coins)),
    p: e.pickaxeTier,
    s: e.swordTier,
    a: e.armorTier,
    b: e.bag,
  });
}

export function parseEconomy(raw: string | undefined | null): PlayerEconomy | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as {
      c?: number;
      coins?: number;
      p?: number;
      pickaxeTier?: number;
      s?: number;
      swordTier?: number;
      a?: number;
      armorTier?: number;
      b?: Partial<Record<ItemId, number>>;
      bag?: Partial<Record<ItemId, number>>;
    };
    const coins = typeof parsed.c === 'number' ? parsed.c : parsed.coins;
    const pick = (parsed.p ?? parsed.pickaxeTier ?? 0) as ToolTier;
    const sword = (parsed.s ?? parsed.swordTier ?? 0) as ToolTier;
    const armor = (parsed.a ?? parsed.armorTier ?? 0) as ToolTier;
    const bagSrc = parsed.b ?? parsed.bag ?? {};
    return {
      coins: typeof coins === 'number' && Number.isFinite(coins) ? Math.max(0, Math.floor(coins)) : 50,
      pickaxeTier: Math.max(0, Math.min(3, Math.round(pick))) as ToolTier,
      swordTier: Math.max(0, Math.min(3, Math.round(sword))) as ToolTier,
      armorTier: Math.max(0, Math.min(3, Math.round(armor))) as ToolTier,
      bag: { ...DEFAULT_ECONOMY.bag, ...bagSrc },
    };
  } catch {
    return null;
  }
}

export function loadEconomy(playerId?: string): PlayerEconomy {
  try {
    const key = playerId ? `${ECON_KEY}_${playerId}` : ECON_KEY;
    const raw = window.localStorage.getItem(key) ?? (playerId ? null : window.localStorage.getItem(ECON_KEY));
    if (!raw) return structuredClone(DEFAULT_ECONOMY);
    return parseEconomy(raw) ?? structuredClone(DEFAULT_ECONOMY);
  } catch {
    return structuredClone(DEFAULT_ECONOMY);
  }
}

export function saveEconomy(e: PlayerEconomy, playerId?: string): void {
  try {
    const key = playerId ? `${ECON_KEY}_${playerId}` : ECON_KEY;
    window.localStorage.setItem(key, JSON.stringify(e));
  } catch {
    // Ignore storage errors
  }
}

export function loadLocalChests(): Record<string, ChestSlots> {
  try {
    const raw = window.localStorage.getItem(CHESTS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, ChestSlots>;
  } catch {
    return {};
  }
}

export function saveLocalChests(chests: Record<string, ChestSlots>): void {
  try {
    window.localStorage.setItem(CHESTS_KEY, JSON.stringify(chests));
  } catch {
    // Ignore
  }
}

export function loadLocalSigns(): Record<string, SignRecord> {
  try {
    const raw = window.localStorage.getItem(SIGNS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, SignRecord>;
  } catch {
    return {};
  }
}

export function saveLocalSigns(signs: Record<string, SignRecord>): void {
  try {
    window.localStorage.setItem(SIGNS_KEY, JSON.stringify(signs));
  } catch {
    // Ignore
  }
}

export function loadLocalFlags(): Record<string, FlagRecord> {
  try {
    const raw = window.localStorage.getItem(FLAGS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, FlagRecord>;
  } catch {
    return {};
  }
}

export function saveLocalFlags(flags: Record<string, FlagRecord>): void {
  try {
    window.localStorage.setItem(FLAGS_KEY, JSON.stringify(flags));
  } catch {
    // Ignore
  }
}

export function swordDamageForTier(tier: ToolTier): number {
  if (tier === 3) return 48;
  if (tier === 2) return 32;
  if (tier === 1) return 20;
  return 10;
}

export function pickaxeName(tier: ToolTier): string {
  return ['Taxta Kazma', 'Dəmir Kazma', 'Qızıl Kazma', 'Almaz Kazma'][tier] || 'Taxta Kazma';
}

export function swordName(tier: ToolTier): string {
  return ['Balta', 'Dəmir Qılınc', 'Qızıl Qılınc', 'Almaz Qılınc'][tier] || 'Balta';
}

export function depositIntoChest(slots: ChestSlots, itemId: ItemId, amount: number): { next: ChestSlots; deposited: number } {
  const next = slots.map((s) => (s ? { ...s } : null));
  const maxStack = ITEMS[itemId]?.maxStack ?? 99;
  let remaining = amount;

  // 1. Stack into existing slot first (e.g. 25 gold sits inside ONE slot!)
  for (let i = 0; i < next.length && remaining > 0; i++) {
    const slot = next[i];
    if (slot && slot.itemId === itemId && slot.qty < maxStack) {
      const add = Math.min(remaining, maxStack - slot.qty);
      slot.qty += add;
      remaining -= add;
    }
  }
  // 2. Otherwise use first empty slot
  for (let i = 0; i < next.length && remaining > 0; i++) {
    if (!next[i]) {
      const add = Math.min(remaining, maxStack);
      next[i] = { itemId, qty: add };
      remaining -= add;
    }
  }
  return { next, deposited: amount - remaining };
}
