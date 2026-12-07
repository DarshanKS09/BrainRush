import type { CrushObject, CrushResult } from './crushMaster.types';
import { MATERIAL_CONFIGS } from './crushObjects';

/** Material effect types */
export type MaterialEffect = 'squash' | 'crack' | 'collapse' | 'break' | 'crumple';

/** Animation stages for a crush cycle */
export type CrushStage = 'idle' | 'descent' | 'contact' | 'impact' | 'effects' | 'release' | 'reward';

/** Animation state for a single crush cycle */
export interface CrushAnimationState {
  object: CrushObject;
  startY: number;
  pressY: number;
  isCrushing: boolean;
  stage: CrushStage;
  stageProgress: number; // 0.0 to 1.0 within current stage
  contactProgress: number; // 0.0 to 1.0 overall contact quality
  impactProgress: number; // 0.0 to 1.0 overall impact quality
  releaseProgress: number; // 0.0 to 1.0 overall release quality
  finished: boolean;
  result?: CrushResult;
  particleEffect?: 'crack' | 'break' | 'squash' | 'collapse' | 'crumple' | 'stretch';
}

/** Press position states */
export const PRESS_POSITIONS = {
  top: 20,
  bottom: 180,
  returned: 20,
};

/** Animation durations in milliseconds per stage */
export const ANIMATION_DURATIONS = {
  idle: 0,
  descent: 600,
  contact: 200,
  impact: 300,
  effects: 200,
  release: 600,
  reward: 400,
};

/** Material-specific animation profiles */
export const MATERIAL_ANIMATION_PROFILES: Record<keyof typeof MATERIAL_CONFIGS, {
  contactOffset: number;
  impactScale: number;
  effectIntensity: number;
}> = {
  common: { contactOffset: 0, impactScale: 1, effectIntensity: 1 },
  uncommon: { contactOffset: 0.05, impactScale: 1.1, effectIntensity: 1.2 },
  rare: { contactOffset: 0.1, impactScale: 1.2, effectIntensity: 1.4 },
  epic: { contactOffset: 0.15, impactScale: 1.3, effectIntensity: 1.6 },
  legendary: { contactOffset: 0.2, impactScale: 1.4, effectIntensity: 1.8 },
  slime: { contactOffset: 0.12, impactScale: 1.25, effectIntensity: 1.5 },
};

/** Apply material-specific transformation to the object during crushing */
export function getMaterialEffect(
  material: keyof typeof MATERIAL_CONFIGS,
  progress: number
): { scaleX: number; scaleY: number; rotation: number; colorOverride?: string } {
  const config = MATERIAL_CONFIGS[material];

  switch (config.effect) {
    case 'squash': // Rubber - compress vertically, expand horizontally
      return {
        scaleX: 1 + progress * 0.3,
        scaleY: 1 - progress * 0.5,
        rotation: 0,
      };

    case 'crack': // Plastic - show cracks, deform
      return {
        scaleX: 1 - progress * 0.2,
        scaleY: 1 - progress * 0.3,
        rotation: progress * 5,
      };

    case 'collapse': // Sand - collapse into particles
      return {
        scaleX: 1 - progress * 0.8,
        scaleY: 1 - progress * 0.8,
        rotation: 0,
      };

    case 'break': // Glass - cracks and breaks
      return {
        scaleX: 1 - progress * 0.6,
        scaleY: 1 - progress * 0.7,
        rotation: progress * 10,
      };

    case 'crumple': // Metal - fold and crumple
      return {
        scaleX: 1 - progress * 0.4,
        scaleY: 1 - progress * 0.5,
        rotation: progress * 8,
      };

    case 'stretch': // Slime - stretch outward and spread
      return {
        scaleX: 1 - progress * 0.3,
        scaleY: 1 + progress * 0.5,
        rotation: progress * 3,
      };

    default:
      return { scaleX: 1, scaleY: 1, rotation: 0 };
  }
}

/** Get the visual state for a given overall progress (0 to 1) across all stages */
export function getStageForProgress(progress: number): CrushStage {
  const stageNames: CrushStage[] = ['idle', 'descent', 'contact', 'impact', 'effects', 'release', 'reward'];
  const cumulative = [
    ANIMATION_DURATIONS.idle,
    ANIMATION_DURATIONS.idle + ANIMATION_DURATIONS.descent,
    ANIMATION_DURATIONS.idle + ANIMATION_DURATIONS.descent + ANIMATION_DURATIONS.contact,
    ANIMATION_DURATIONS.idle + ANIMATION_DURATIONS.descent + ANIMATION_DURATIONS.contact + ANIMATION_DURATIONS.impact,
    ANIMATION_DURATIONS.idle + ANIMATION_DURATIONS.descent + ANIMATION_DURATIONS.contact + ANIMATION_DURATIONS.impact + ANIMATION_DURATIONS.effects,
    ANIMATION_DURATIONS.idle + ANIMATION_DURATIONS.descent + ANIMATION_DURATIONS.contact + ANIMATION_DURATIONS.impact + ANIMATION_DURATIONS.effects + ANIMATION_DURATIONS.release,
    ANIMATION_DURATIONS.idle + ANIMATION_DURATIONS.descent + ANIMATION_DURATIONS.contact + ANIMATION_DURATIONS.impact + ANIMATION_DURATIONS.effects + ANIMATION_DURATIONS.release + ANIMATION_DURATIONS.reward,
  ];

  for (let i = cumulative.length - 1; i >= 0; i--) {
    if (progress >= cumulative[i]) {
      return stageNames[i];
    }
  }
  return 'idle' as CrushStage;
}

/** Calculate the crush quality based on contact progress */
export function calculateCrushQuality(
  contactProgress: number,
  impactProgress: number
): 'normal' | 'full' | 'perfect' {
  // Perfect crush: full contact with maximum impact
  if (contactProgress >= 0.95 && impactProgress >= 0.95) {
    return 'perfect';
  }
  // Full crush: good contact and impact
  if (contactProgress >= 0.7 && impactProgress >= 0.7) {
    return 'full';
  }
  // Normal crush
  return 'normal';
}