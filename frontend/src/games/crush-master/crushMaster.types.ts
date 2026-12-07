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

/** Game state type */
export type GameState = 'ready' | 'pressing' | 'crushing' | 'releasing' | 'reward' | 'paused' | 'game_over';

/** Score breakdown interface */
export interface ScoreBreakdown {
  basePoints: number;
  qualityMultiplier: number;
  comboMultiplier: number;
  total: number;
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

/** Crush result interface */
export interface CrushResult {
  objectId: string;
  points: number;
  quality: 'normal' | 'full' | 'perfect';
  comboMultiplier: number;
  material: keyof typeof MATERIAL_CONFIGS;
  animated: boolean;
}