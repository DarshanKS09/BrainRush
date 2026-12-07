/** Material rarity levels */
export type MaterialRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'slime';

/** Material configuration interface */
export interface MaterialConfig {
  name: string;
  rarity: MaterialRarity;
  basePoints: number;
  color: string;
  rarityColor: string;
  effect: 'squash' | 'crack' | 'collapse' | 'break' | 'crumple' | 'stretch';
}

/** Material configurations */
export const MATERIAL_CONFIGS: Record<MaterialRarity, MaterialConfig> = {
  common: {
    name: 'Rubber',
    rarity: 'common',
    basePoints: 10,
    color: '#ff6b6b',
    rarityColor: '#ff8c42',
    effect: 'squash',
  },
  uncommon: {
    name: 'Plastic',
    rarity: 'uncommon',
    basePoints: 20,
    color: '#4ecdc4',
    rarityColor: '#6c5ce7',
    effect: 'crack',
  },
  rare: {
    name: 'Sand',
    rarity: 'rare',
    basePoints: 35,
    color: '#ffe65d',
    rarityColor: '#ff8c42',
    effect: 'collapse',
  },
  epic: {
    name: 'Glass',
    rarity: 'epic',
    basePoints: 60,
    color: '#ff8c42',
    rarityColor: '#a855f7',
    effect: 'break',
  },
  legendary: {
    name: 'Metal',
    rarity: 'legendary',
    basePoints: 100,
    color: '#a855f7',
    rarityColor: '#38bdf8',
    effect: 'crumple',
  },
  slime: {
    name: 'Slime',
    rarity: 'slime',
    basePoints: 80,
    color: '#38bdf8',
    rarityColor: '#a855f7',
    effect: 'stretch',
  },
};

/** Default objects per rarity - used for level progression */
export const DEFAULT_OBJECTS: CrushObject[] = [
  { id: 'obj-1', material: 'common' as const, x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  { id: 'obj-2', material: 'uncommon' as const, x: 0, y: 0, width: 35, height: 35, rotation: 0 },
  { id: 'obj-3', material: 'rare' as const, x: 0, y: 0, width: 30, height: 30, rotation: 0 },
  { id: 'obj-4', material: 'epic' as const, x: 0, y: 0, width: 25, height: 25, rotation: 0 },
  { id: 'obj-5', material: 'legendary' as const, x: 0, y: 0, width: 20, height: 20, rotation: 0 },
  { id: 'obj-slime', material: 'slime' as const, x: 0, y: 0, width: 35, height: 35, rotation: 0 },
];

/** Get default object by rarity */
export function getDefaultObject(rarity: MaterialRarity): CrushObject {
  return DEFAULT_OBJECTS.find((obj) => obj.material === rarity) || DEFAULT_OBJECTS[0];
}

/** Crush object interface */
export interface CrushObject {
  id: string;
  material: keyof typeof MATERIAL_CONFIGS;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}