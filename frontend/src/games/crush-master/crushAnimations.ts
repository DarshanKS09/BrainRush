import type { ObjectConfig } from './crushMaster.types';

/** progress 0..1 = crushing progress after contact */
export interface Deformation {
  heightRatio: number;
  widthRatio: number;
  dentAmount: number;
  creaseAmount: number;
  crackAmount: number;
  shattered: boolean;
  splitApart: number;
  bulge: number;
  wobble: number;
  /** Current simulated pressure in MPa (game estimate, not calibrated real physics). 0 before contact. */
  pressureMPa: number;
  /** Peak simulated pressure in MPa reached up to current progress. */
  peakPressureMPa: number;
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

const GLASS_LIKE = new Set(['shatter', 'marble-shatter', 'mug-shatter']);

/** Raw simulated pressure (MPa) at crush progress p, assuming contact has happened. */
function rawPressureMPa(cfg: ObjectConfig, pIn: number): number {
  const p = clamp01(pIn);
  if (p <= 0) return 0;
  const thr = cfg.breakingThreshold;
  const breaks = thr < 1;

  if (breaks && p >= thr) {
    const peakVal = cfg.maxPressureMPa * cfg.peakSpike;
    const elapsed = p - thr;
    let rate = 8; let residual = 0.2;
    switch (cfg.behaviour) {
      case 'shatter': case 'marble-shatter': case 'mug-shatter': rate = 18; residual = 0.07; break;
      case 'egg-crack': rate = 14; residual = 0.05; break;
      case 'chocolate-snap': rate = 10; residual = 0.18; break;
      case 'pencil-crack': rate = 12; residual = 0.15; break;
      case 'crack-split': rate = 7; residual = 0.22; break;
      case 'concrete-crack': rate = 6; residual = 0.18; break;
      case 'toy-flex': rate = 5; residual = 0.28; break;
      case 'hollow-pipe': rate = 4; residual = 0.32; break;
      default: rate = 8; residual = 0.2;
    }
    return peakVal * (residual + (1 - residual) * Math.exp(-elapsed * rate));
  }

  const t = breaks ? clamp01(p / thr) : p;
  let v = cfg.maxPressureMPa * (0.06 + 0.94 * Math.pow(t, breaks ? 1.35 : 0.85));
  if (breaks) v *= 1 + (cfg.peakSpike - 1) * Math.pow(t, 6);
        if (cfg.behaviour === 'elastic-rebound' || cfg.behaviour === 'sponge-recover') {
    // Air/elastic escapes near full compression: pressure eases at the end.
    const ease = clamp01((p - 0.85) / 0.15);
    v *= 1 - 0.3 * ease;
  }
  // squash-spread / buckle-dent already have their own easing / final shape handling
  if (cfg.behaviour === 'slow-compress') v = cfg.maxPressureMPa * (0.1 + 0.9 * p);
  return Math.max(0, v);
}

/** Current + peak simulated pressure at progress p. Peak is the max up to p (sampled). */
export function pressureAt(cfg: ObjectConfig, progress: number): { current: number; peak: number } {
  const p = clamp01(progress);
  if (p <= 0) return { current: 0, peak: 0 };
  let peak = 0;
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const v = rawPressureMPa(cfg, (p * i) / steps);
    if (v > peak) peak = v;
  }
  return { current: rawPressureMPa(cfg, p), peak };
}

export function computeDeformation(cfg: ObjectConfig, progress: number, reboundPhase = 0): Deformation {
  const p = clamp01(progress);
  const rebound = cfg.reboundAmount * reboundPhase;

  let heightRatio = lerp(1, cfg.finalHeightRatio, easeInOut(p));
  let widthRatio = lerp(1, cfg.finalWidthRatio, easeOutCubic(p));
  let dent = 0, crease = 0, crack = 0, split = 0, bulge = 0;
  const broken = cfg.breakingThreshold < 1 && p >= cfg.breakingThreshold;
  const shattered = GLASS_LIKE.has(cfg.behaviour) && broken;

  switch (cfg.behaviour) {
    case 'squash-spread':
      heightRatio = lerp(1, cfg.finalHeightRatio, easeOutCubic(p));
      widthRatio = lerp(1, cfg.finalWidthRatio, easeOutCubic(p));
      bulge = Math.sin(Math.min(1, p * 1.2) * Math.PI) * 0.6;
      if (cfg.reboundAmount > 0.2 && reboundPhase > 0) {
        const rec = clamp01(reboundPhase);
        heightRatio = lerp(heightRatio, lerp(cfg.finalHeightRatio, 0.9, cfg.reboundAmount), rec);
        widthRatio = lerp(widthRatio, lerp(cfg.finalWidthRatio, 1.1, cfg.reboundAmount), rec);
      }
      break;
    case 'elastic-rebound':
      heightRatio = lerp(1, cfg.finalHeightRatio, easeInOut(p));
      widthRatio = lerp(1, cfg.finalWidthRatio, easeInOut(p));
      bulge = Math.sin(p * Math.PI) * 0.5;
      if (rebound > 0) {
        heightRatio = lerp(heightRatio, lerp(cfg.finalHeightRatio, 1, cfg.reboundAmount), reboundPhase);
        widthRatio = lerp(widthRatio, lerp(cfg.finalWidthRatio, 1, cfg.reboundAmount), reboundPhase);
      }
      break;
    case 'sponge-recover':
      heightRatio = lerp(1, cfg.finalHeightRatio, easeInOut(p));
      widthRatio = lerp(1, cfg.finalWidthRatio, easeOutCubic(p));
      bulge = Math.sin(p * Math.PI) * 0.25;
      if (reboundPhase > 0) {
        const rec = clamp01(reboundPhase) * cfg.reboundAmount;
        heightRatio = lerp(heightRatio, lerp(cfg.finalHeightRatio, 0.98, cfg.reboundAmount), rec);
        widthRatio = lerp(widthRatio, lerp(cfg.finalWidthRatio, 1.02, cfg.reboundAmount), rec);
      }
      break;
    case 'buckle-dent':
      dent = clamp01((p - 0.15) * 1.4);
      widthRatio = lerp(1, cfg.finalWidthRatio, easeOutCubic(p)) + Math.sin(p * Math.PI) * 0.12 * (1 - p);
      heightRatio = lerp(1, cfg.finalHeightRatio, clamp01(p * 1.15));
      break;
    case 'crease-flatten':
      crease = clamp01((p - 0.1) * 1.2);
      dent = crease * 0.7;
      widthRatio = lerp(1, cfg.finalWidthRatio, easeInOut(p)) + Math.sin(p * 9) * 0.04 * (1 - p);
      break;
    case 'toy-flex':
      dent = clamp01((p - 0.2) * 1.2);
      crack = clamp01((p - 0.45) * 2.0);
      if (broken) {
        const t = clamp01((p - cfg.breakingThreshold) / (1 - cfg.breakingThreshold));
        split = clamp01((p - cfg.breakingThreshold) * 4);
        heightRatio = lerp(0.7, cfg.finalHeightRatio, t);
        widthRatio = lerp(1.1, cfg.finalWidthRatio, t);
      } else {
        heightRatio = lerp(1, 0.72, easeInOut(p));
        widthRatio = 1 + p * 0.12;
      }
      break;
    case 'crack-split':
      crack = clamp01((p - 0.25) * 1.8);
      if (broken) {
        const t = clamp01((p - cfg.breakingThreshold) / (1 - cfg.breakingThreshold));
        split = clamp01((p - cfg.breakingThreshold) * 4);
        heightRatio = lerp(0.82, cfg.finalHeightRatio, easeInOut(t));
      } else {
        heightRatio = lerp(1, 0.82, easeInOut(p));
        widthRatio = 1 + p * 0.05;
      }
      break;
    case 'pencil-crack':
      crack = clamp01((p - 0.2) * 2.2);
      if (broken) {
        const t = clamp01((p - cfg.breakingThreshold) * 3);
        split = clamp01((p - cfg.breakingThreshold) * 5);
        heightRatio = lerp(0.9, cfg.finalHeightRatio, t);
        widthRatio = lerp(1.02, cfg.finalWidthRatio, t);
      } else {
        heightRatio = lerp(1, 0.92, easeInOut(p));
        widthRatio = 1 + p * 0.04;
      }
      break;
    case 'chocolate-snap':
      crack = clamp01((p - 0.15) * 2.5);
      if (broken) {
        const t = clamp01((p - cfg.breakingThreshold) * 3);
        split = clamp01((p - cfg.breakingThreshold) * 4);
        heightRatio = lerp(0.88, cfg.finalHeightRatio, t);
        widthRatio = lerp(1.03, cfg.finalWidthRatio, t);
      } else {
        heightRatio = lerp(1, 0.9, easeInOut(p));
        widthRatio = 1 + p * 0.05;
      }
      break;
    case 'concrete-crack':
      crack = clamp01((p - 0.3) * 1.6);
      if (broken) {
        const t = clamp01((p - cfg.breakingThreshold) / (1 - cfg.breakingThreshold));
        split = clamp01((p - cfg.breakingThreshold) * 3);
        heightRatio = lerp(0.9, cfg.finalHeightRatio, t);
        widthRatio = lerp(1.03, cfg.finalWidthRatio, t);
      } else {
        heightRatio = lerp(1, 0.93, easeInOut(p));
        widthRatio = 1 + p * 0.03;
      }
      break;
    case 'egg-crack':
      crack = clamp01((p - 0.1) * 3.0);
      if (broken) {
        const drop = clamp01((p - cfg.breakingThreshold) * 5);
        heightRatio = lerp(0.95, cfg.finalHeightRatio, drop);
        widthRatio = lerp(1.05, cfg.finalWidthRatio, drop);
        dent = clamp01((p - cfg.breakingThreshold) * 4);
      } else {
        heightRatio = lerp(1, 0.97, easeInOut(p));
        widthRatio = 1 + p * 0.03;
      }
      break;
    case 'shatter':
    case 'marble-shatter':
    case 'mug-shatter':
      if (!broken) {
        crack = clamp01(p * 1.8) * 0.9;
        heightRatio = lerp(1, 0.92, easeInOut(p));
        widthRatio = 1 + p * 0.06;
      } else {
        const drop = clamp01((p - cfg.breakingThreshold) * 6);
        heightRatio = lerp(0.92, cfg.finalHeightRatio, drop);
        widthRatio = lerp(1.03, cfg.finalWidthRatio, drop);
      }
      break;
    case 'hollow-pipe':
      dent = clamp01((p - 0.55) * 1.8);
      crease = dent * 0.8;
      if (broken) {
        const t = clamp01((p - cfg.breakingThreshold) / (1 - cfg.breakingThreshold));
        heightRatio = lerp(0.85, cfg.finalHeightRatio, t);
        widthRatio = lerp(1.08, cfg.finalWidthRatio, t);
      } else {
        heightRatio = lerp(1, 0.88, easeInOut(p));
        widthRatio = 1 + p * 0.08;
      }
      break;
    case 'slow-compress':
      heightRatio = lerp(1, cfg.finalHeightRatio, p);
      widthRatio = lerp(1, cfg.finalWidthRatio, p);
      bulge = p * 0.15;
      break;
  }

  const pr = pressureAt(cfg, p);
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
    pressureMPa: pr.current,
    peakPressureMPa: pr.peak,
  };
}

/** Create shards/splinters/chunks at break moment. Coordinates relative to object centre (pixels). */
export function spawnFragments(cfg: ObjectConfig, count: number): Fragment[] {
  const frags: Fragment[] = [];
  const isGlass = GLASS_LIKE.has(cfg.behaviour);
  const palette: Record<string, string[]> = {
    shatter: ['#cffafe', '#67e8f9', '#a5f3fc'],
    'marble-shatter': ['#bfdbfe', '#93c5fd', '#60a5fa'],
    'mug-shatter': ['#f9a8d4', '#f472b6', '#fce7f3'],
    'egg-crack': ['#fef3c7', '#fff7ed', '#fde68a'],
    'crack-split': ['#d97706', '#92400e', '#b45309'],
    'pencil-crack': ['#f59e0b', '#d97706', '#44403c'],
    'concrete-crack': ['#a8a29e', '#78716c', '#d6d3d1'],
    'chocolate-snap': ['#92400e', '#78350f', '#451a03'],
    'toy-flex': ['#c4b5fd', '#a78bfa', '#8b5cf6'],
  };
  const colors = palette[cfg.behaviour] ?? [cfg.color, cfg.accentColor];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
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
      color: colors[Math.floor(Math.random() * colors.length)],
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
    shatter: ['#cffafe', '#67e8f9', '#a5f3fc'],
    'slow-compress': ['#94a3b8', '#cbd5e1'],
    'egg-crack': ['#facc15', '#fef3c7', '#f59e0b'],
    'marble-shatter': ['#bfdbfe', '#93c5fd'],
    'mug-shatter': ['#f9a8d4', '#f472b6'],
    'pencil-crack': ['#f59e0b', '#44403c'],
    'sponge-recover': ['#fef08a', '#fde047'],
    'chocolate-snap': ['#92400e', '#78350f'],
    'concrete-crack': ['#a8a29e', '#78716c'],
    'hollow-pipe': ['#cbd5e1', '#94a3b8'],
    'toy-flex': ['#c4b5fd', '#a78bfa'],
  };
  const palette = colours[cfg.behaviour] ?? [cfg.color, cfg.accentColor];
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

/** Draw a live pressure graph (samples in MPa) with a dashed peak line. */
export function drawPressureGraph(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  samples: number[], maxMPa: number, peakMPa: number,
) {
  const safeMax = Math.max(10, maxMPa);
  ctx.fillStyle = '#05080f';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(56,189,248,0.18)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    const gy = y + (h / 4) * i;
    ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); ctx.stroke();
  }
  // Peak dashed line
  if (peakMPa > 0) {
    const py = y + h - (peakMPa / safeMax) * h;
    ctx.strokeStyle = 'rgba(251,191,36,0.55)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x + w, py); ctx.stroke();
    ctx.setLineDash([]);
  }
  if (samples.length < 1) return;
  const stepX = samples.length > 1 ? w / (samples.length - 1) : w;
  // Area fill
  ctx.beginPath();
  samples.forEach((v, i) => {
    const px = x + i * stepX;
    const py = y + h - Math.min(1, v / safeMax) * h;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.lineTo(x + (samples.length - 1) * stepX, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(56,189,248,0.14)';
  ctx.fill();
  // Live head dot
  const last = samples[samples.length - 1];
  const hx = x + (samples.length - 1) * stepX;
  const hy = y + h - Math.min(1, last / safeMax) * h;
  ctx.fillStyle = '#7dd3fc';
  ctx.beginPath(); ctx.arc(hx, hy, 2.2, 0, Math.PI * 2); ctx.fill();
}
