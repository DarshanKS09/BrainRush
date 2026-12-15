/** Sound catalogue for BrainRush.
 *
 *  Every effect is synthesized from a tiny declarative recipe (one oscillator
 *  plus optional filtered noise). No audio files, no external URLs, nothing to
 *  license or download — the recipes are original. The manager renders each
 *  recipe once into an AudioBuffer (see audioManager.ts).
 */

export type SoundName =
  | 'uiTap'
  | 'correct'
  | 'wrong'
  | 'win'
  | 'loss'
  | 'levelComplete'
  | 'targetChange'
  | 'lifeLost'
  | 'lowLives'
  | 'missedTarget'
  | 'countdown'
  | 'start'
  | 'metallicTap'
  | 'hydraulicMotor'
  | 'pressContact'
  | 'basketballCompress'
  | 'tennisFelt'
  | 'sodaCanCrush'
  | 'rubberSquish'
  | 'plasticCrack'
  | 'glassBreak'
  | 'sandCrush'
  | 'metalCrush'
  | 'slimeSplash'
  | 'scoreReward'
  | 'comboMilestone'
  | 'focusCorrect'
  | 'focusWrong'
  | 'focusTargetChange'
  | 'focusWin'
  | 'focusLoss'
  | 'move'
  | 'blocked'
  | 'stop'
  | 'falseStart'
  | 'perfectWin'
  | 'colorRed'
  | 'colorGreen'
  | 'colorBlue'
  | 'colorYellow'
  | 'paintPour'
  | 'paintStir'
  | 'paintReveal'
  | 'sprayConveyor'
  | 'sprayPositioner'
  | 'sprayGun'
  | 'sprayHolder'
  | 'sprayFan';

export interface ToneSpec {
  /** Starting frequency in Hzs. */
  freq: number;
  /** Optional exponential glide target in Hz. */
  to?: number;
  /** Duration in seconds. */
  dur: number;
  /** Start offset in seconds (for arpeggios). */
  delay?: number;
  type?: OscillatorType | 'noise';
  /** Optional band-pass filter centre frequency in Hz. Used when type is 'noise'. */
  filter?: number;
  /** Optional Q factor for the filter. Used when type is 'noise'. */
  q?: number;
  /** Peak gain 0..1 before the per-sound level is applied. */
  gain?: number;
}

export interface NoiseSpec {
  dur: number;
  delay?: number;
  gain?: number;
  /** Band-pass centre frequency in Hz. */
  filter?: number;
  q?: number;
}

export interface SoundSpec {
  tones?: ToneSpec[];
  noises?: NoiseSpec[];
  /** Peak level 0..1 applied on top of the master volume. */
  level?: number;
  /** Two plays closer together than this are treated as one event. */
  minGapMs?: number;
  /** Terminal sounds (win/loss) cut whatever is still playing. */
  terminal?: boolean;
}

/** Interaction tap: short, quiet, and safe to repeat rapidly. */
const TAP: SoundSpec = {
  tones: [{ freq: 760, dur: 0.035, type: 'triangle', gain: 0.35 }],
  level: 0.32,
  minGapMs: 45,
};

export const SOUNDS: Record<SoundName, SoundSpec> = {
  // --- ordinary interaction -------------------------------------------------
  uiTap: TAP,
  move: {
    tones: [{ freq: 440, dur: 0.035, type: 'triangle', gain: 0.32 }],
    level: 0.3,
    minGapMs: 60,
  },
  blocked: {
    tones: [{ freq: 110, to: 82, dur: 0.09, type: 'sine', gain: 0.4 }],
    noises: [{ dur: 0.05, gain: 0.16, filter: 500, q: 0.9 }],
    level: 0.34,
    minGapMs: 120,
  },
  metallicTap: {
    tones: [{ freq: 1480, dur: 0.05, type: 'square', gain: 0.5 }],
    noises: [{ dur: 0.05, gain: 0.5, filter: 3400, q: 1.6 }],
    level: 0.7,
    minGapMs: 10,
  },
  hydraulicMotor: {
    // Low pump rumble + higher mechanical whine + filtered hydraulic hiss.
    tones: [
      { freq: 74, to: 62, dur: 0.68, type: 'sawtooth', gain: 0.32 },
      { freq: 148, to: 124, dur: 0.68, type: 'triangle', gain: 0.20 },
      { freq: 310, to: 270, dur: 0.58, type: 'sine', gain: 0.10, delay: 0.04 },
    ],
    noises: [
      { dur: 0.62, gain: 0.15, filter: 520, q: 0.65 },
      { dur: 0.22, gain: 0.07, filter: 1750, q: 0.9, delay: 0.12 },
    ],
    level: 0.48,
    minGapMs: 560,
  },
  pressContact: {
    // A low mechanical thump with a short steel-on-steel clunk.
    tones: [
      { freq: 92, to: 48, dur: 0.24, type: 'sine', gain: 0.72 },
      { freq: 430, to: 185, dur: 0.12, type: 'triangle', gain: 0.30, delay: 0.015 },
      { freq: 1180, to: 620, dur: 0.055, type: 'sine', gain: 0.12, delay: 0.025 },
    ],
    noises: [
      { dur: 0.16, gain: 0.38, filter: 760, q: 0.8 },
      { dur: 0.055, gain: 0.18, filter: 2600, q: 1.2, delay: 0.025 },
    ],
    level: 0.62,
    minGapMs: 160,
  },
  basketballCompress: {
    // Air-filled rubber: deep flex, tacky surface friction and a short air release.
    tones: [
      { freq: 118, to: 72, dur: 0.34, type: 'triangle', gain: 0.52 },
      { freq: 54, to: 42, dur: 0.28, type: 'sine', gain: 0.28, delay: 0.025 },
      { freq: 245, to: 175, dur: 0.18, type: 'sine', gain: 0.14, delay: 0.05 },
    ],
    noises: [
      { dur: 0.25, gain: 0.22, filter: 230, q: 0.7 },
      { dur: 0.12, gain: 0.10, filter: 1050, q: 1.0, delay: 0.08 },
    ],
    level: 0.52,
    minGapMs: 420,
  },
  tennisFelt: {
    // Soft felt friction over a compressed rubber core; deliberately quieter than metal.
    tones: [
      { freq: 168, to: 105, dur: 0.24, type: 'triangle', gain: 0.38 },
      { freq: 92, to: 68, dur: 0.18, type: 'sine', gain: 0.20, delay: 0.035 },
    ],
    noises: [
      { dur: 0.30, gain: 0.24, filter: 620, q: 0.55 },
      { dur: 0.12, gain: 0.09, filter: 1850, q: 1.1, delay: 0.08 },
    ],
    level: 0.43,
    minGapMs: 420,
  },
  sodaCanCrush: {
    // Thin aluminium wall: sharp crinkle over hollow metallic resonance.
    tones: [
      { freq: 255, to: 118, dur: 0.32, type: 'sawtooth', gain: 0.30 },
      { freq: 720, to: 330, dur: 0.19, type: 'triangle', gain: 0.24, delay: 0.015 },
      { freq: 112, to: 76, dur: 0.28, type: 'sine', gain: 0.28, delay: 0.03 },
    ],
    noises: [
      { dur: 0.34, gain: 0.32, filter: 2350, q: 1.1 },
      { dur: 0.24, gain: 0.20, filter: 760, q: 0.7, delay: 0.035 },
      { dur: 0.09, gain: 0.12, filter: 4200, q: 1.4, delay: 0.12 },
    ],
    level: 0.56,
    minGapMs: 420,
  },
  rubberSquish: {
    tones: [{ freq: 150, to: 80, dur: 0.2, type: 'triangle', gain: 0.4 }],
    noises: [{ dur: 0.1, gain: 0.2, filter: 200, q: 0.8 }],
    level: 0.4,
    minGapMs: 80,
  },
  plasticCrack: {
    tones: [{ freq: 440, to: 220, dur: 0.15, type: 'sawtooth', gain: 0.5 }],
    noises: [{ dur: 0.06, gain: 0.2, filter: 800, q: 1.2 }],
    level: 0.5,
    minGapMs: 100,
  },
  glassBreak: {
    tones: [{ freq: 1200, dur: 0.1, type: 'sine', gain: 0.5 }],
    noises: [{ dur: 0.05, gain: 0.3, filter: 2800, q: 2.0 }],
    level: 0.55,
    minGapMs: 120,
  },
  sandCrush: {
    tones: [{ freq: 220, dur: 0.15, type: 'noise', gain: 0.3 }],
    noises: [{ dur: 0.3, gain: 0.2, filter: 400, q: 0.6 }],
    level: 0.35,
    minGapMs: 100,
  },
  metalCrush: {
    tones: [{ freq: 180, to: 100, dur: 0.3, type: 'sine', gain: 0.4 }],
    noises: [{ dur: 0.15, gain: 0.3, filter: 200, q: 0.7 }],
    level: 0.5,
    minGapMs: 150,
  },
  slimeSplash: {
    tones: [{ freq: 330, dur: 0.2, type: 'sine', gain: 0.35 }],
    noises: [{ dur: 0.25, gain: 0.25, filter: 300, q: 0.9 }],
    level: 0.3,
    minGapMs: 100,
  },
  scoreReward: {
    tones: [{ freq: 783.99, dur: 0.1, type: 'sine', gain: 0.4 },
    { freq: 1046.5, dur: 0.1, type: 'sine', gain: 0.42, delay: 0.08 },
    ],
    level: 0.4,
    minGapMs: 200,
  },
  comboMilestone: {
    tones: [{ freq: 523.25, dur: 0.1, type: 'sine', gain: 0.45 },
    { freq: 659.25, dur: 0.1, type: 'sine', gain: 0.45, delay: 0.07 },
    { freq: 783.99, dur: 0.1, type: 'sine', gain: 0.48, delay: 0.09 },
    ],
    level: 0.45,
    minGapMs: 500,
  },
  stop: {
    tones: [
      { freq: 660, dur: 0.06, type: 'sine', gain: 0.42 },
      { freq: 990, dur: 0.05, type: 'sine', gain: 0.18, delay: 0.04 },
    ],
    level: 0.34,
    minGapMs: 80,
  },
  countdown: {
    tones: [{ freq: 880, dur: 0.05, type: 'sine', gain: 0.35 }],
    level: 0.3,
    minGapMs: 80,
  },
  start: {
    tones: [
      { freq: 523.25, dur: 0.09, type: 'sine', gain: 0.4 },
      { freq: 783.99, dur: 0.11, type: 'sine', gain: 0.42, delay: 0.07 },
    ],
    level: 0.34,
    minGapMs: 150,
  },

  // --- correct / incorrect --------------------------------------------------
  correct: {
    tones: [
      { freq: 659.25, dur: 0.07, type: 'sine', gain: 0.44 },
      { freq: 987.77, dur: 0.09, type: 'sine', gain: 0.42, delay: 0.055 },
    ],
    level: 0.4,
    minGapMs: 90,
  },
  wrong: {
    tones: [
      { freq: 196, to: 165, dur: 0.16, type: 'sawtooth', gain: 0.4 },
      { freq: 147, dur: 0.1, type: 'square', gain: 0.2, delay: 0.06 },
    ],
    level: 0.36,
    minGapMs: 140,
  },
  falseStart: {
    tones: [{ freq: 233, to: 185, dur: 0.14, type: 'square', gain: 0.38 }],
    level: 0.34,
    minGapMs: 140,
  },

  // --- game won / lost ------------------------------------------------------
  win: {
    tones: [
      { freq: 523.25, dur: 0.1, type: 'sine', gain: 0.46 },
      { freq: 659.25, dur: 0.1, type: 'sine', gain: 0.46, delay: 0.09 },
      { freq: 783.99, dur: 0.1, type: 'sine', gain: 0.46, delay: 0.18 },
      { freq: 1046.5, dur: 0.24, type: 'sine', gain: 0.5, delay: 0.27 },
    ],
    level: 0.45,
    minGapMs: 1200,
    terminal: true,
  },
  loss: {
    tones: [
      { freq: 392, dur: 0.13, type: 'sine', gain: 0.44 },
      { freq: 329.63, dur: 0.13, type: 'sine', gain: 0.42, delay: 0.12 },
      { freq: 261.63, to: 220, dur: 0.24, type: 'sine', gain: 0.42, delay: 0.24 },
    ],
    level: 0.42,
    minGapMs: 1200,
    terminal: true,
  },

  // --- contextual -----------------------------------------------------------
  levelComplete: {
    tones: [
      { freq: 783.99, dur: 0.08, type: 'sine', gain: 0.44 },
      { freq: 1046.5, dur: 0.12, type: 'sine', gain: 0.46, delay: 0.07 },
    ],
    level: 0.38,
    minGapMs: 200,
  },
  targetChange: {
    tones: [
      { freq: 880, dur: 0.055, type: 'sine', gain: 0.32 },
      { freq: 1174.66, dur: 0.08, type: 'sine', gain: 0.3, delay: 0.045 },
    ],
    level: 0.3,
    minGapMs: 300,
  },
  lifeLost: {
    tones: [
      { freq: 330, to: 262, dur: 0.1, type: 'square', gain: 0.36 },
      { freq: 220, dur: 0.13, type: 'square', gain: 0.26, delay: 0.08 },
    ],
    level: 0.34,
    minGapMs: 200,
  },
  lowLives: {
    tones: [
      { freq: 466.16, dur: 0.06, type: 'triangle', gain: 0.34 },
      { freq: 349.23, dur: 0.09, type: 'triangle', gain: 0.32, delay: 0.07 },
    ],
    level: 0.3,
    minGapMs: 400,
  },
  missedTarget: {
    tones: [{ freq: 262, to: 196, dur: 0.18, type: 'square', gain: 0.36 }],
    noises: [{ dur: 0.06, gain: 0.12, filter: 700, q: 0.8 }],
    level: 0.34,
    minGapMs: 200,
  },

  // --- Focus Rush -----------------------------------------------------------
  focusCorrect: {
    tones: [
      { freq: 1046.5, dur: 0.06, type: 'sine', gain: 0.42 },
      { freq: 1318.5, dur: 0.1, type: 'sine', gain: 0.44, delay: 0.05 },
    ],
    noises: [{ dur: 0.04, gain: 0.1, filter: 4200, q: 1.4, delay: 0.005 }],
    level: 0.38,
    minGapMs: 70,
  },
  focusWrong: {
    tones: [
      { freq: 165, to: 124, dur: 0.18, type: 'sawtooth', gain: 0.42 },
      { freq: 110, dur: 0.12, type: 'square', gain: 0.2, delay: 0.05 },
    ],
    level: 0.36,
    minGapMs: 220,
  },
  focusTargetChange: {
    tones: [
      { freq: 587.33, dur: 0.07, type: 'sine', gain: 0.32 },
      { freq: 880, dur: 0.09, type: 'sine', gain: 0.32, delay: 0.06 },
      { freq: 1174.66, dur: 0.12, type: 'sine', gain: 0.28, delay: 0.13 },
    ],
    level: 0.3,
    minGapMs: 400,
  },
  focusWin: {
    tones: [
      { freq: 523.25, dur: 0.1, type: 'sine', gain: 0.46 },
      { freq: 659.25, dur: 0.1, type: 'sine', gain: 0.46, delay: 0.09 },
      { freq: 783.99, dur: 0.1, type: 'sine', gain: 0.46, delay: 0.18 },
      { freq: 1046.5, dur: 0.16, type: 'sine', gain: 0.5, delay: 0.27 },
      { freq: 1567.98, dur: 0.2, type: 'sine', gain: 0.24, delay: 0.34 },
    ],
    level: 0.45,
    minGapMs: 1200,
    terminal: true,
  },
  focusLoss: {
    tones: [
      { freq: 392, to: 349.23, dur: 0.14, type: 'sine', gain: 0.44 },
      { freq: 277.18, dur: 0.14, type: 'sine', gain: 0.4, delay: 0.12 },
      { freq: 196, to: 155, dur: 0.26, type: 'sine', gain: 0.4, delay: 0.24 },
    ],
    level: 0.42,
    minGapMs: 1200,
    terminal: true,
  },
  perfectWin: {
    tones: [
      { freq: 659.25, dur: 0.08, type: 'sine', gain: 0.44 },
      { freq: 880, dur: 0.08, type: 'sine', gain: 0.46, delay: 0.075 },
      { freq: 1174.66, dur: 0.18, type: 'sine', gain: 0.48, delay: 0.15 },
      { freq: 1567.98, dur: 0.2, type: 'sine', gain: 0.24, delay: 0.24 },
    ],
    level: 0.44,
    minGapMs: 1200,
    terminal: true,
  },

  // --- Color Sequence playback tones (one per pad) --------------------------
  colorRed: {
    tones: [{ freq: 261.63, dur: 0.28, type: 'sine', gain: 0.42 }],
    level: 0.4,
    minGapMs: 60,
  },
  colorGreen: {
    tones: [{ freq: 329.63, dur: 0.28, type: 'sine', gain: 0.42 }],
    level: 0.4,
    minGapMs: 60,
  },
  colorBlue: {
    tones: [{ freq: 392.0, dur: 0.28, type: 'sine', gain: 0.42 }],
    level: 0.4,
    minGapMs: 60,
  },
  colorYellow: {
    tones: [{ freq: 523.25, dur: 0.28, type: 'sine', gain: 0.42 }],
    level: 0.4,
    minGapMs: 60,
  },

  // --- Paint Mix (relaxing, non-competitive) -------------------------------
  paintPour: {
    tones: [{ freq: 110, dur: 1.2, type: 'sine', gain: 0.18 }],
    noises: [{ dur: 1.2, gain: 0.22, filter: 400, q: 0.7 }],
    level: 0.3,
    minGapMs: 200,
  },
  paintStir: {
    tones: [{ freq: 220, dur: 0.15, type: 'sine', gain: 0.2 }],
    noises: [{ dur: 0.12, gain: 0.14, filter: 3000, q: 1.0 }],
    level: 0.28,
    minGapMs: 60,
  },
  paintReveal: {
    tones: [
      { freq: 523.25, dur: 0.12, type: 'sine', gain: 0.4 },
      { freq: 659.25, dur: 0.12, type: 'sine', gain: 0.42, delay: 0.08 },
      { freq: 783.99, dur: 0.16, type: 'sine', gain: 0.44, delay: 0.16 },
      { freq: 1046.5, dur: 0.3, type: 'sine', gain: 0.46, delay: 0.24 },
    ],
    level: 0.38,
    minGapMs: 800,
  },

  // --- Paint Studio spray machine (all synthesized, no files needed) -------
  sprayConveyor: {
    // Low conveyor motor rumble with roller whine and belt hiss.
    tones: [
      { freq: 84, to: 70, dur: 0.68, type: 'sawtooth', gain: 0.26 },
      { freq: 168, to: 140, dur: 0.68, type: 'triangle', gain: 0.16 },
      { freq: 290, to: 250, dur: 0.58, type: 'sine', gain: 0.09, delay: 0.04 },
    ],
    noises: [
      { dur: 0.62, gain: 0.14, filter: 420, q: 0.7 },
      { dur: 0.24, gain: 0.08, filter: 1500, q: 0.9, delay: 0.12 },
    ],
    level: 0.46,
    minGapMs: 560,
  },
  sprayPositioner: {
    // Servo clamp: short actuator whir, clunk, settle.
    tones: [
      { freq: 240, to: 110, dur: 0.24, type: 'sawtooth', gain: 0.28 },
      { freq: 640, to: 420, dur: 0.16, type: 'triangle', gain: 0.14, delay: 0.02 },
      { freq: 92, to: 55, dur: 0.16, type: 'sine', gain: 0.32, delay: 0.2 },
    ],
    noises: [{ dur: 0.1, gain: 0.16, filter: 1100, q: 1.0, delay: 0.19 }],
    level: 0.5,
    minGapMs: 240,
  },
  sprayGun: {
    // Pneumatic spray: air hiss and mist atomisation. Replayed while spraying.
    tones: [{ freq: 1850, to: 1420, dur: 0.62, type: 'sine', gain: 0.1 }],
    noises: [
      { dur: 0.66, gain: 0.32, filter: 3900, q: 0.8 },
      { dur: 0.66, gain: 0.18, filter: 2100, q: 1.0 },
    ],
    level: 0.52,
    minGapMs: 560,
  },
  sprayHolder: {
    // Rotating holder drive: soft geared whir.
    tones: [
      { freq: 126, to: 172, dur: 0.66, type: 'triangle', gain: 0.18 },
      { freq: 252, to: 344, dur: 0.66, type: 'sine', gain: 0.1 },
    ],
    noises: [{ dur: 0.66, gain: 0.09, filter: 620, q: 0.8 }],
    level: 0.38,
    minGapMs: 560,
  },
  sprayFan: {
    // Drying fan: broad whoosh.
    tones: [{ freq: 150, to: 190, dur: 0.66, type: 'triangle', gain: 0.14 }],
    noises: [
      { dur: 0.66, gain: 0.2, filter: 850, q: 0.55 },
      { dur: 0.5, gain: 0.12, filter: 2800, q: 0.7, delay: 0.08 },
    ],
    level: 0.42,
    minGapMs: 560,
  },
};

/** Playback tone for a Color Sequence pad index. */
export const COLOR_TONES: SoundName[] = ['colorRed', 'colorGreen', 'colorBlue', 'colorYellow'];

/** Win/loss sound for a game id. Gameplay never reads this — only the sound
 *  that accompanies an authoritative final result. */
export function outcomeSound(gameId: string, outcome: 'win' | 'loss'): SoundName {
  if (gameId === 'focus_rush') return outcome === 'win' ? 'focusWin' : 'focusLoss';
  return outcome === 'win' ? 'win' : 'loss';
}

export const AUDIO_STORAGE_KEYS = {
  muted: 'brainrush:audio:muted',
  volume: 'brainrush:audio:volume',
} as const;

export const DEFAULT_VOLUME = 0.7;
