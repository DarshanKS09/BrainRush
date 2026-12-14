/** Crush Master types - hydraulic press simulator. */
export type ObjectType = 'slime' | 'rubberBall' | 'plasticBottle' | 'aluminiumCan' | 'woodenBlock' | 'glassBottle' | 'metalBlock';

export type MaterialBehaviour =
  | 'squash-spread'
  | 'elastic-rebound'
  | 'buckle-dent'
  | 'crease-flatten'
  | 'crack-split'
  | 'shatter'
  | 'slow-compress';

export interface ObjectConfig {
  id: ObjectType;
  displayName: string;
  material: string;
  behaviourDescription: string;
  behaviour: MaterialBehaviour;
  crushDurationSec: number;
  resistance: number; // 0 (instant) - 1 (max)
  breakingThreshold: number; // 0-1 progress at which it breaks (glass 0.55, wood 0.7)
  finalHeightRatio: number; // final height / original height
  finalWidthRatio: number; // final width / original width
  reboundAmount: number; // 0-1 how much it springs back on release (rubber high)
  soundName: 'slimeSplash' | 'rubberSquish' | 'plasticCrack' | 'metalCrush' | 'blocked' | 'glassBreak' | 'metalCrush';
  color: string;
  accentColor: string;
}

export const OBJECT_CONFIGS: Record<ObjectType, ObjectConfig> = {
  slime: {
    id: 'slime',
    displayName: 'Slime',
    material: 'Soft, elastic',
    behaviourDescription: 'Squeezes and spreads',
    behaviour: 'squash-spread',
    crushDurationSec: 2,
    resistance: 0.05,
    breakingThreshold: 1,
    finalHeightRatio: 0.12,
    finalWidthRatio: 2.4,
    reboundAmount: 0.05,
    soundName: 'slimeSplash',
    color: '#22c55e',
    accentColor: '#86efac',
  },
  rubberBall: {
    id: 'rubberBall',
    displayName: 'Rubber Ball',
    material: 'Elastic',
    behaviourDescription: 'Compresses and rebounds',
    behaviour: 'elastic-rebound',
    crushDurationSec: 3,
    resistance: 0.15,
    breakingThreshold: 1,
    finalHeightRatio: 0.25,
    finalWidthRatio: 1.6,
    reboundAmount: 0.55,
    soundName: 'rubberSquish',
    color: '#ef4444',
    accentColor: '#fca5a5',
  },
  plasticBottle: {
    id: 'plasticBottle',
    displayName: 'Plastic Bottle',
    material: 'Thin plastic',
    behaviourDescription: 'Collapses and deforms',
    behaviour: 'buckle-dent',
    crushDurationSec: 4,
    resistance: 0.3,
    breakingThreshold: 1,
    finalHeightRatio: 0.18,
    finalWidthRatio: 1.5,
    reboundAmount: 0,
    soundName: 'plasticCrack',
    color: '#38bdf8',
    accentColor: '#7dd3fc',
  },
  aluminiumCan: {
    id: 'aluminiumCan',
    displayName: 'Aluminium Can',
    material: 'Thin metal',
    behaviourDescription: 'Buckles and flattens',
    behaviour: 'crease-flatten',
    crushDurationSec: 5,
    resistance: 0.45,
    breakingThreshold: 1,
    finalHeightRatio: 0.14,
    finalWidthRatio: 1.7,
    reboundAmount: 0,
    soundName: 'metalCrush',
    color: '#cbd5e1',
    accentColor: '#f1f5f9',
  },
  woodenBlock: {
    id: 'woodenBlock',
    displayName: 'Wooden Block',
    material: 'Hard solid',
    behaviourDescription: 'Cracks and breaks',
    behaviour: 'crack-split',
    crushDurationSec: 7,
    resistance: 0.8,
    breakingThreshold: 0.7,
    finalHeightRatio: 0.35,
    finalWidthRatio: 1.1,
    reboundAmount: 0,
    soundName: 'blocked',
    color: '#92400e',
    accentColor: '#d97706',
  },
  glassBottle: {
    id: 'glassBottle',
    displayName: 'Glass Bottle',
    material: 'Brittle',
    behaviourDescription: 'Shatters into fragments',
    behaviour: 'shatter',
    crushDurationSec: 3,
    resistance: 0.4,
    breakingThreshold: 0.55,
    finalHeightRatio: 0.08,
    finalWidthRatio: 1.8,
    reboundAmount: 0,
    soundName: 'glassBreak',
    color: '#a5f3fc',
    accentColor: '#e0f2fe',
  },
  metalBlock: {
    id: 'metalBlock',
    displayName: 'Metal Block',
    material: 'Heavy solid',
    behaviourDescription: 'Resists pressure, compresses slowly',
    behaviour: 'slow-compress',
    crushDurationSec: 10,
    resistance: 1,
    breakingThreshold: 1,
    finalHeightRatio: 0.5,
    finalWidthRatio: 1.15,
    reboundAmount: 0,
    soundName: 'metalCrush',
    color: '#64748b',
    accentColor: '#94a3b8',
  },
};

export const OBJECT_ORDER: ObjectType[] = [
  'slime',
  'rubberBall',
  'plasticBottle',
  'aluminiumCan',
  'woodenBlock',
  'glassBottle',
  'metalBlock',
];

export type PressPhase =
  | 'menu'
  | 'ready'
  | 'descending'
  | 'contact'
  | 'crushing'
  | 'holding'
  | 'retracting'
  | 'done';

/** Kept for the old scoring helper. */
export interface ScoreBreakdown {
  basePoints: number;
  qualityMultiplier: number;
  comboMultiplier: number;
  total: number;
}
