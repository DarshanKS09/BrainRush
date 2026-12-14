import type { ObjectConfig } from './crushMaster.types';

/** progress 0..1 = crushing progress after contact */
export interface Deformation {
  heightRatio: number; // current height / original (1 = undeformed)
  widthRatio: number;
  dentAmount: number; // plastic/can dents 0..1
  creaseAmount: number; // can creases 0..1
  crackAmount: number; // wood cracks 0..1, glass pre-shatter cracks
  shattered: boolean;
  splitApart: number; // wood halves separate 0..1
  bulge: number; // rubber/slime bulge at sides
  wobble: number; // extra shape noise
}

export interface Fragment {
  x: number; y: number; vx: number; vy: number;
  rotation: number; vr: number; size: number; life: number; color: string;
}

export interface Particle {
  x: number; y: number; vx: number; vy: number; life: number; maxLife: number;
  size: number; color: string; alpha: number;
}

export function clamp01(v: number) { return Math.max(0, Math.min(1, v)); }
export function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
function easeOutCubic(t: number) { return 1 - Math.pow(1 - t, 3); }
function easeInOut(t: number) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

export function computeDeformation(cfg: ObjectConfig, progress: number, reboundPhase = 0): Deformation {
  const p = clamp01(progress);
  // rebound: after release rubber expands partially (reboundPhase 0..1 of retract)
  const rebound = cfg.reboundAmount * reboundPhase;

  let heightRatio = lerp(1, cfg.finalHeightRatio, easeInOut(p));
  let widthRatio = lerp(1, cfg.finalWidthRatio, easeOutCubic(p));
  let dent = 0, crease = 0, crack = 0, split = 0, bulge = 0;
  const shattered = cfg.behaviour === 'shatter' && p >= cfg.breakingThreshold;

  switch (cfg.behaviour) {
    case 'squash-spread': // slime: fast, wide spread, bulging blob
      heightRatio = lerp(1, cfg.finalHeightRatio, easeOutCubic(p));
      widthRatio = lerp(1, cfg.finalWidthRatio, easeOutCubic(p));
      bulge = Math.sin(Math.min(1, p * 1.2) * Math.PI) * 0.6;
      crack = 0;
      break;
    case 'elastic-rebound': // rubber ball
      heightRatio = lerp(1, cfg.finalHeightRatio, easeInOut(p));
      widthRatio = lerp(1, cfg.finalWidthRatio, easeInOut(p));
      bulge = Math.sin(p * Math.PI) * 0.5;
      // apply rebound toward original shape during retract
      if (rebound > 0) {
        heightRatio = lerp(heightRatio, lerp(cfg.finalHeightRatio, 1, cfg.reboundAmount), reboundPhase);
        widthRatio = lerp(widthRatio, lerp(cfg.finalWidthRatio, 1, cfg.reboundAmount), reboundPhase);
      }
      break;
    case 'buckle-dent': // plastic bottle
      dent = clamp01((p - 0.15) * 1.4);
      widthRatio = lerp(1, cfg.finalWidthRatio, easeOutCubic(p)) + Math.sin(p * Math.PI) * 0.12 * (1 - p);
      heightRatio = lerp(1, cfg.finalHeightRatio, clamp01(p * 1.15));
      break;
    case 'crease-flatten': // aluminium can
      crease = clamp01((p - 0.1) * 1.2);
      dent = crease * 0.7;
      widthRatio = lerp(1, cfg.finalWidthRatio, easeInOut(p)) + Math.sin(p * 9) * 0.04 * (1 - p);
      break;
    case 'crack-split': // wooden block
      crack = clamp01((p - 0.25) * 1.8);
      if (p >= cfg.breakingThreshold) {
        split = clamp01((p - cfg.breakingThreshold) * 4);
        heightRatio = lerp(1, cfg.finalHeightRatio, easeInOut((p - cfg.breakingThreshold) * 2 + cfg.breakingThreshold));
      } else {
        heightRatio = lerp(1, 0.82, easeInOut(p)); // barely compresses before cracking
        widthRatio = 1 + p * 0.05;
      }
      break;
    case 'shatter': // glass
      if (!shattered) {
        crack = clamp01(p * 1.8) * 0.9;
        heightRatio = lerp(1, 0.92, easeInOut(p));
        widthRatio = 1 + p * 0.06;
      } else {
        // Fast drop over the next ~15% of progress: sudden, but still visible.
        const drop = clamp01((p - cfg.breakingThreshold) * 6);
        heightRatio = lerp(0.92, cfg.finalHeightRatio, drop);
        widthRatio = lerp(1.03, cfg.finalWidthRatio, drop);
      }
      break;
    case 'slow-compress': // metal block: linear slow, tiny bulge
      heightRatio = lerp(1, cfg.finalHeightRatio, p);
      widthRatio = lerp(1, cfg.finalWidthRatio, p);
      bulge = p * 0.15;
      break;
  }

  if (rebound > 0 && cfg.behaviour !== 'elastic-rebound') {
    // others: negligible
  }

  return {
    heightRatio: Math.max(0.02, heightRatio),
    widthRatio,
    dentAmount: dent,
    creaseAmount: crease,
    crackAmount: crack,
    shattered,
    splitApart: split,
    bulge,
    wobble: p > 0 && p < 1 ? Math.sin(p * 20) * 0.02 * (1 - p) : 0,
  };
}

/** Create shards for glass / wood splinters at break moment. Coordinates relative to object centre (pixels). */
export function spawnFragments(cfg: ObjectConfig, count: number): Fragment[] {
  const frags: Fragment[] = [];
  const isGlass = cfg.behaviour === 'shatter';
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.4; // mostly upward/outward
    const speed = isGlass ? 120 + Math.random() * 280 : 60 + Math.random() * 160;
    frags.push({
      x: (Math.random() - 0.5) * 60,
      y: (Math.random() - 0.5) * 30,
      vx: Math.cos(angle) * speed + (Math.random() - 0.5) * 200,
      vy: Math.sin(angle) * speed - 60,
      rotation: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 14,
      size: isGlass ? 5 + Math.random() * 14 : 6 + Math.random() * 18,
      life: 1,
      color: isGlass ? (Math.random() > 0.5 ? '#cffafe' : '#67e8f9') : cfg.color,
    });
  }
  return frags;
}

export function stepFragments(frags: Fragment[], dt: number, floorY: number) {
  for (const f of frags) {
    f.vy += 900 * dt;
    f.vx *= 0.985;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    f.rotation += f.vr * dt;
    if (f.y > floorY) { f.y = floorY; f.vy *= -0.25; f.vx *= 0.6; f.vr *= 0.4; }
  }
}

export function spawnParticles(cfg: ObjectConfig, n: number): Particle[] {
  const colours: Record<string, string[]> = {
    'squash-spread': ['#4ade80', '#22c55e', '#86efac'],
    'elastic-rebound': ['#fca5a5', '#ef4444'],
    'buckle-dent': ['#7dd3fc', '#38bdf8'],
    'crease-flatten': ['#e2e8f0', '#94a3b8'],
    'crack-split': ['#d97706', '#92400e', '#b45309'],
    'shatter': ['#cffafe', '#67e8f9', '#a5f3fc'],
    'slow-compress': ['#94a3b8', '#cbd5e1'],
  };
  const palette = colours[cfg.behaviour] ?? [cfg.color];
  const out: Particle[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      x: (Math.random() - 0.5) * 40,
      y: (Math.random() - 0.5) * 10,
      vx: (Math.random() - 0.5) * 260,
      vy: -Math.random() * 220 - 20,
      life: 1,
      maxLife: 0.6 + Math.random() * 0.7,
      size: 2 + Math.random() * 4,
      color: palette[Math.floor(Math.random() * palette.length)],
      alpha: 1,
    });
  }
  return out;
}

export function stepParticles(ps: Particle[], dt: number) {
  for (const p of ps) {
    p.life -= dt / p.maxLife;
    p.vy += 500 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.alpha = Math.max(0, p.life);
  }
}
