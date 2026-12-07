import type { ScoreBreakdown } from './crushMaster.types';

/** Crush quality multipliers */
export const CRUSH_QUALITY_MULTIPLIERS: Record<'normal' | 'full' | 'perfect', number> = {
  normal: 1.0,
  full: 1.5,
  perfect: 2.0,
};

/** Combo multipliers */
export const COMBO_MULTIPLIERS: Record<number, number> = {
  1: 1.0,
  2: 1.0,
  3: 1.0,
  4: 1.0,
  5: 1.2,
  6: 1.2,
  7: 1.2,
  8: 1.2,
  9: 1.2,
  10: 1.5,
  11: 1.5,
  12: 1.5,
  13: 1.5,
  14: 1.5,
  15: 1.5,
  16: 1.5,
  17: 1.5,
  18: 1.5,
  19: 1.5,
  20: 2.0,
  21: 2.0,
  22: 2.0,
  23: 2.0,
  24: 2.0,
  25: 2.0,
  26: 2.0,
  27: 2.0,
  28: 2.0,
  29: 2.0,
  30: 2.0,
};

/** Calculate score from base points, quality, and combo */
export function calculateScore(
  basePoints: number,
  quality: 'normal' | 'full' | 'perfect',
  combo: number
): ScoreBreakdown {
  const qualityMultiplier = CRUSH_QUALITY_MULTIPLIERS[quality];
  const comboMultiplier = COMBO_MULTIPLIERS[combo] || 1.0;

  const total = Math.round(basePoints * qualityMultiplier * comboMultiplier);

  return {
    basePoints,
    qualityMultiplier,
    comboMultiplier,
    total,
  };
}

/** Get combo multiplier text */
export function getComboMultiplierText(combo: number): string {
  const multiplier = COMBO_MULTIPLIERS[combo] || 1.0;
  if (combo >= 20) return `x${multiplier} (Legendary!)`;
  if (combo >= 10) return `x${multiplier}`;
  if (combo >= 5) return `x${multiplier}`;
  return `x${multiplier}`;
}

/** Get quality multiplier text */
export function getQualityMultiplierText(quality: 'normal' | 'full' | 'perfect'): string {
  const multiplier = CRUSH_QUALITY_MULTIPLIERS[quality];
  return `x${multiplier}`;
}