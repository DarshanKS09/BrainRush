/** Crush Master types - hydraulic press simulator. */
import type { SoundName } from '../../audio/audioConfig';

export type ObjectType =
  | 'slime'
  | 'tennisBall'
  | 'rubberBall'
  | 'rubberDuck'
  | 'basketball'
  | 'plasticBottle'
  | 'plasticToy'
  | 'aluminiumCan'
  | 'sodaCan'
  | 'glassBottle'
  | 'glassMarble'
  | 'woodenBlock'
  | 'woodenPencil'
  | 'ceramicMug'
  | 'cardboardBox'
  | 'egg'
  | 'sponge'
  | 'chocolateBar'
  | 'steelPipe'
  | 'concreteBlock'
  | 'metalBlock';

export type MaterialBehaviour =
  | 'squash-spread'
  | 'elastic-rebound'
  | 'buckle-dent'
  | 'crease-flatten'
  | 'crack-split'
  | 'shatter'
  | 'slow-compress'
  | 'egg-crack'
  | 'marble-shatter'
  | 'pencil-crack'
  | 'mug-shatter'
  | 'sponge-recover'
  | 'chocolate-snap'
  | 'concrete-crack'
  | 'hollow-pipe'
  | 'toy-flex';

export interface ObjectConfig {
  id: ObjectType;
  displayName: string;
  material: string;
  materialShort: string; // short label for menu (e.g. 'Elastic')
  behaviourDescription: string;
  behaviour: MaterialBehaviour;
  crushDurationSec: number;
  resistance: number; // 0 (instant) - 1 (max)
  breakingThreshold: number; // 0-1 progress at which it breaks (glass 0.55, wood 0.7)
  finalHeightRatio: number; // final height / original height
  finalWidthRatio: number; // final width / original width
  reboundAmount: number; // 0-1 how much it springs back on release (rubber high)
  soundName: SoundName;
  /** Continuous creak/stress sound during compression (rate-limited). */
  stressSoundName?: SoundName;
  color: string;
  accentColor: string;
  /** Max simulated pressure ceiling for this object (MPa), derived from resistance. */
  maxPressureMPa: number;
  /** Peak-pressure multiplier relative to steady compression (1 = no spike at break). */
  peakSpike: number;
  /** Final material condition label shown on results screen. */
  finalCondition: string;
}

export const OBJECT_CONFIGS: Record<ObjectType, ObjectConfig> = {
  slime: {
    id: 'slime',
    displayName: 'Slime',
    material: 'Soft, elastic',
    materialShort: 'Soft',
    behaviourDescription: 'Squeezes and spreads',
    behaviour: 'squash-spread',
    crushDurationSec: 2,
    resistance: 0.05,
    breakingThreshold: 1,
    finalHeightRatio: 0.12,
    finalWidthRatio: 2.4,
    reboundAmount: 0.05,
    soundName: 'slimeSplash',
    stressSoundName: 'slimeSplash',
    color: '#22c55e',
    accentColor: '#86efac',
    maxPressureMPa: 8,
    peakSpike: 1.1,
    finalCondition: 'Spread flat',
  },
  tennisBall: {
    id: 'tennisBall',
    displayName: 'Tennis Ball',
    material: 'Elastic rubber/felt',
    materialShort: 'Elastic',
    behaviourDescription: 'Compresses, then springs back',
    behaviour: 'elastic-rebound',
    crushDurationSec: 2.5,
    resistance: 0.18,
    breakingThreshold: 1,
    finalHeightRatio: 0.28,
    finalWidthRatio: 1.55,
    reboundAmount: 0.8,
    soundName: 'tennisFelt',
    stressSoundName: 'tennisFelt',
    color: '#d9f99d',
    accentColor: '#bef264',
    maxPressureMPa: 18,
    peakSpike: 1.2,
    finalCondition: 'Rebounded mostly intact',
  },
  rubberBall: {
    id: 'rubberBall',
    displayName: 'Rubber Ball',
    material: 'Elastic',
    materialShort: 'Elastic',
    behaviourDescription: 'Compresses and rebounds',
    behaviour: 'elastic-rebound',
    crushDurationSec: 3,
    resistance: 0.15,
    breakingThreshold: 1,
    finalHeightRatio: 0.25,
    finalWidthRatio: 1.6,
    reboundAmount: 0.55,
    soundName: 'rubberSquish',
    stressSoundName: 'rubberSquish',
    color: '#ef4444',
    accentColor: '#fca5a5',
    maxPressureMPa: 15,
    peakSpike: 1.15,
    finalCondition: 'Rebounded partway',
  },
  basketball: {
    id: 'basketball',
    displayName: 'Basketball',
    material: 'Air-filled rubber',
    materialShort: 'Air-filled',
    behaviourDescription: 'Bulges, then slowly deflates',
    behaviour: 'elastic-rebound',
    crushDurationSec: 4,
    resistance: 0.22,
    breakingThreshold: 1,
    finalHeightRatio: 0.32,
    finalWidthRatio: 1.5,
    reboundAmount: 0.35,
    soundName: 'basketballCompress',
    stressSoundName: 'basketballCompress',
    color: '#f97316',
    accentColor: '#fdba74',
    maxPressureMPa: 22,
    peakSpike: 1.25,
    finalCondition: 'Deflated, wrinkled',
  },
  rubberDuck: {
    id: 'rubberDuck',
    displayName: 'Rubber Duck',
    material: 'Soft flexible rubber',
    materialShort: 'Soft',
    behaviourDescription: 'Squeaks and squashes flat',
    behaviour: 'squash-spread',
    crushDurationSec: 2.5,
    resistance: 0.12,
    breakingThreshold: 1,
    finalHeightRatio: 0.18,
    finalWidthRatio: 1.8,
    reboundAmount: 0.65,
    soundName: 'rubberSquish',
    stressSoundName: 'rubberSquish',
    color: '#facc15',
    accentColor: '#fde047',
    maxPressureMPa: 12,
    peakSpike: 1.2,
    finalCondition: 'Squashed flat, then recovered',
  },
  plasticBottle: {
    id: 'plasticBottle',
    displayName: 'Plastic Bottle',
    material: 'Thin plastic',
    materialShort: 'Plastic',
    behaviourDescription: 'Collapses and deforms',
    behaviour: 'buckle-dent',
    crushDurationSec: 4,
    resistance: 0.3,
    breakingThreshold: 1,
    finalHeightRatio: 0.18,
    finalWidthRatio: 1.5,
    reboundAmount: 0,
    soundName: 'plasticCrack',
    stressSoundName: 'plasticCrack',
    color: '#38bdf8',
    accentColor: '#7dd3fc',
    maxPressureMPa: 35,
    peakSpike: 1.3,
    finalCondition: 'Collapsed flat',
  },
  plasticToy: {
    id: 'plasticToy',
    displayName: 'Plastic Toy',
    material: 'Rigid plastic',
    materialShort: 'Rigid plastic',
    behaviourDescription: 'Flexes, cracks, then flattens',
    behaviour: 'toy-flex',
    crushDurationSec: 5,
    resistance: 0.45,
    breakingThreshold: 0.82,
    finalHeightRatio: 0.16,
    finalWidthRatio: 1.6,
    reboundAmount: 0,
    soundName: 'plasticCrack',
    stressSoundName: 'plasticCrack',
    color: '#a78bfa',
    accentColor: '#c4b5fd',
    maxPressureMPa: 55,
    peakSpike: 1.35,
    finalCondition: 'Flattened and cracked',
  },
  aluminiumCan: {
    id: 'aluminiumCan',
    displayName: 'Aluminium Can',
    material: 'Thin metal',
    materialShort: 'Metal',
    behaviourDescription: 'Buckles and flattens',
    behaviour: 'crease-flatten',
    crushDurationSec: 5,
    resistance: 0.45,
    breakingThreshold: 1,
    finalHeightRatio: 0.14,
    finalWidthRatio: 1.7,
    reboundAmount: 0,
    soundName: 'metalCrush',
    stressSoundName: 'metalCrush',
    color: '#cbd5e1',
    accentColor: '#f1f5f9',
    maxPressureMPa: 62,
    peakSpike: 1.3,
    finalCondition: 'Crumpled flat',
  },
  sodaCan: {
    id: 'sodaCan',
    displayName: 'Soda Can',
    material: 'Thin aluminium',
    materialShort: 'Aluminium',
    behaviourDescription: 'Folds and creases flat',
    behaviour: 'crease-flatten',
    crushDurationSec: 4,
    resistance: 0.38,
    breakingThreshold: 1,
    finalHeightRatio: 0.12,
    finalWidthRatio: 1.85,
    reboundAmount: 0,
    soundName: 'sodaCanCrush',
    stressSoundName: 'sodaCanCrush',
    color: '#ef4444',
    accentColor: '#fca5a5',
    maxPressureMPa: 48,
    peakSpike: 1.4,
    finalCondition: 'Folded flat',
  },
  glassBottle: {
    id: 'glassBottle',
    displayName: 'Glass Bottle',
    material: 'Brittle',
    materialShort: 'Brittle',
    behaviourDescription: 'Shatters into fragments',
    behaviour: 'shatter',
    crushDurationSec: 3,
    resistance: 0.4,
    breakingThreshold: 0.55,
    finalHeightRatio: 0.08,
    finalWidthRatio: 1.8,
    reboundAmount: 0,
    soundName: 'glassBreak',
    stressSoundName: 'glassBreak',
    color: '#a5f3fc',
    accentColor: '#e0f2fe',
    maxPressureMPa: 70,
    peakSpike: 1.6,
    finalCondition: 'Shattered into fragments',
  },
  glassMarble: {
    id: 'glassMarble',
    displayName: 'Glass Marble',
    material: 'Brittle solid',
    materialShort: 'Brittle',
    behaviourDescription: 'Cracks, then bursts into shards',
    behaviour: 'marble-shatter',
    crushDurationSec: 2,
    resistance: 0.55,
    breakingThreshold: 0.45,
    finalHeightRatio: 0.06,
    finalWidthRatio: 2.0,
    reboundAmount: 0,
    soundName: 'glassBreak',
    stressSoundName: 'glassBreak',
    color: '#93c5fd',
    accentColor: '#bfdbfe',
    maxPressureMPa: 110,
    peakSpike: 1.8,
    finalCondition: 'Burst into tiny shards',
  },
  woodenBlock: {
    id: 'woodenBlock',
    displayName: 'Wooden Block',
    material: 'Hard solid',
    materialShort: 'Hard',
    behaviourDescription: 'Cracks and breaks',
    behaviour: 'crack-split',
    crushDurationSec: 7,
    resistance: 0.8,
    breakingThreshold: 0.7,
    finalHeightRatio: 0.35,
    finalWidthRatio: 1.1,
    reboundAmount: 0,
    soundName: 'blocked',
    stressSoundName: 'blocked',
    color: '#92400e',
    accentColor: '#d97706',
    maxPressureMPa: 145,
    peakSpike: 1.45,
    finalCondition: 'Split into two halves',
  },
  woodenPencil: {
    id: 'woodenPencil',
    displayName: 'Wooden Pencil',
    material: 'Wood and graphite',
    materialShort: 'Wood',
    behaviourDescription: 'Snaps along its length',
    behaviour: 'pencil-crack',
    crushDurationSec: 2.5,
    resistance: 0.25,
    breakingThreshold: 0.5,
    finalHeightRatio: 0.22,
    finalWidthRatio: 1.3,
    reboundAmount: 0,
    soundName: 'blocked',
    stressSoundName: 'plasticCrack',
    color: '#f59e0b',
    accentColor: '#fcd34d',
    maxPressureMPa: 28,
    peakSpike: 1.3,
    finalCondition: 'Snapped into splinters',
  },
  ceramicMug: {
    id: 'ceramicMug',
    displayName: 'Ceramic Mug',
    material: 'Brittle ceramic',
    materialShort: 'Ceramic',
    behaviourDescription: 'Fractures into ceramic pieces',
    behaviour: 'mug-shatter',
    crushDurationSec: 3.5,
    resistance: 0.48,
    breakingThreshold: 0.6,
    finalHeightRatio: 0.1,
    finalWidthRatio: 1.9,
    reboundAmount: 0,
    soundName: 'glassBreak',
    stressSoundName: 'glassBreak',
    color: '#f472b6',
    accentColor: '#f9a8d4',
    maxPressureMPa: 85,
    peakSpike: 1.55,
    finalCondition: 'Fractured into pieces',
  },
  cardboardBox: {
    id: 'cardboardBox',
    displayName: 'Cardboard Box',
    material: 'Lightweight cardboard',
    materialShort: 'Cardboard',
    behaviourDescription: 'Fold walls collapse flat',
    behaviour: 'buckle-dent',
    crushDurationSec: 3,
    resistance: 0.1,
    breakingThreshold: 1,
    finalHeightRatio: 0.15,
    finalWidthRatio: 1.7,
    reboundAmount: 0,
    soundName: 'plasticCrack',
    stressSoundName: 'plasticCrack',
    color: '#d6a35c',
    accentColor: '#e8c07a',
    maxPressureMPa: 12,
    peakSpike: 1.15,
    finalCondition: 'Folded flat',
  },
  egg: {
    id: 'egg',
    displayName: 'Egg',
    material: 'Fragile organic shell',
    materialShort: 'Fragile',
    behaviourDescription: 'Cracks, then bursts open',
    behaviour: 'egg-crack',
    crushDurationSec: 1.8,
    resistance: 0.12,
    breakingThreshold: 0.35,
    finalHeightRatio: 0.08,
    finalWidthRatio: 2.2,
    reboundAmount: 0,
    soundName: 'plasticCrack',
    stressSoundName: 'plasticCrack',
    color: '#fef3c7',
    accentColor: '#fde68a',
    maxPressureMPa: 9,
    peakSpike: 1.4,
    finalCondition: 'Cracked and burst open',
  },
  sponge: {
    id: 'sponge',
    displayName: 'Sponge',
    material: 'Highly compressible foam',
    materialShort: 'Foam',
    behaviourDescription: 'Compresses, then slowly recovers',
    behaviour: 'sponge-recover',
    crushDurationSec: 3,
    resistance: 0.08,
    breakingThreshold: 1,
    finalHeightRatio: 0.2,
    finalWidthRatio: 1.35,
    reboundAmount: 0.85,
    soundName: 'sandCrush',
    stressSoundName: 'sandCrush',
    color: '#fde047',
    accentColor: '#fef08a',
    maxPressureMPa: 10,
    peakSpike: 1.05,
    finalCondition: 'Compressed, then recovered',
  },
  chocolateBar: {
    id: 'chocolateBar',
    displayName: 'Chocolate Bar',
    material: 'Soft brittle solid',
    materialShort: 'Soft solid',
    behaviourDescription: 'Snaps into chunks',
    behaviour: 'chocolate-snap',
    crushDurationSec: 2.5,
    resistance: 0.2,
    breakingThreshold: 0.45,
    finalHeightRatio: 0.14,
    finalWidthRatio: 1.45,
    reboundAmount: 0,
    soundName: 'plasticCrack',
    stressSoundName: 'plasticCrack',
    color: '#78350f',
    accentColor: '#92400e',
    maxPressureMPa: 20,
    peakSpike: 1.3,
    finalCondition: 'Snapped into chunks',
  },
  steelPipe: {
    id: 'steelPipe',
    displayName: 'Steel Pipe',
    material: 'Heavy hollow metal',
    materialShort: 'Steel',
    behaviourDescription: 'Resists hard, then buckles',
    behaviour: 'hollow-pipe',
    crushDurationSec: 9,
    resistance: 0.9,
    breakingThreshold: 0.75,
    finalHeightRatio: 0.28,
    finalWidthRatio: 1.45,
    reboundAmount: 0,
    soundName: 'metalCrush',
    stressSoundName: 'metalCrush',
    color: '#94a3b8',
    accentColor: '#cbd5e1',
    maxPressureMPa: 210,
    peakSpike: 1.35,
    finalCondition: 'Buckled and flattened',
  },
  concreteBlock: {
    id: 'concreteBlock',
    displayName: 'Concrete Block',
    material: 'Extremely hard brittle',
    materialShort: 'Concrete',
    behaviourDescription: 'Cracks, then crumbles',
    behaviour: 'concrete-crack',
    crushDurationSec: 8,
    resistance: 0.95,
    breakingThreshold: 0.65,
    finalHeightRatio: 0.3,
    finalWidthRatio: 1.2,
    reboundAmount: 0,
    soundName: 'blocked',
    stressSoundName: 'blocked',
    color: '#78716c',
    accentColor: '#a8a29e',
    maxPressureMPa: 240,
    peakSpike: 1.4,
    finalCondition: 'Crumbled into rubble',
  },
  metalBlock: {
    id: 'metalBlock',
    displayName: 'Metal Block',
    material: 'Heavy solid',
    materialShort: 'Heavy solid',
    behaviourDescription: 'Resists pressure, compresses slowly',
    behaviour: 'slow-compress',
    crushDurationSec: 10,
    resistance: 1,
    breakingThreshold: 1,
    finalHeightRatio: 0.5,
    finalWidthRatio: 1.15,
    reboundAmount: 0,
    soundName: 'metalCrush',
    stressSoundName: 'metalCrush',
    color: '#64748b',
    accentColor: '#94a3b8',
    maxPressureMPa: 280,
    peakSpike: 1.2,
    finalCondition: 'Slightly compressed, dented',
  },
};

export const OBJECT_ORDER: ObjectType[] = [
  'slime',
  'tennisBall',
  'rubberBall',
  'rubberDuck',
  'basketball',
  'plasticBottle',
  'plasticToy',
  'aluminiumCan',
  'sodaCan',
  'glassBottle',
  'glassMarble',
  'woodenBlock',
  'woodenPencil',
  'ceramicMug',
  'cardboardBox',
  'egg',
  'sponge',
  'chocolateBar',
  'steelPipe',
  'concreteBlock',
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
