import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { playSound, useAudioScope, unlockAudio, setMuted } from '../audio';

type Phase = 'idle' | 'running';

type Ball = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  escaped: boolean;
  escapeTime: number;
};

type ScissorSplitSettings = {
  ballSpeed: number;
  ringRotationSpeed: number;
  ringRotationDirection: 1 | -1;
  gapSize: number; // radians - size of the escape gap in the ring
  ballColor: string;
  soundEnabled: boolean;
  bladeCount: number; // number of scissor units
  bladeLength: number; // length of each blade
  bladeThickness: number; // thickness/width of blades
};

const DEFAULT_SETTINGS: ScissorSplitSettings = {
  ballSpeed: 200,
  ringRotationSpeed: 1.0,
  ringRotationDirection: 1,
  gapSize: 0.4, // radians - escape gap
  ballColor: '#22d3ee',
  soundEnabled: true,
  bladeCount: 2,
  bladeLength: 100,
  bladeThickness: 15,
};

// Color presets for balls
const COLOR_PRESETS = ['#22d3ee', '#8b5cf6', '#e879f9', '#fbbf24', '#34d399', '#f87171', '#ffffff', '#f472b6'];
const BALL_RADIUS = 6;
const MAX_BALLS = 50000;
const ESCAPE_EFFECT_MS = 600;

// ---------- Utility functions ----------

function normAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r;
}

function angularDist(a: number, b: number): number {
  let d = Math.abs(normAngle(a) - normAngle(b));
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

function makeIdleBall(color: string): Ball {
  return { x: 0, y: 0, vx: 0, vy: 0, color, escaped: false, escapeTime: 0 };
}

// ---------- Scissor / Blade utilities ----------

/**
 * Compute the two blade edge angles for a scissor at the given rotation angle.
 * 
 * For a scissor at rotation angle `rot`:
 * - The pivot is at radius from center (60% of ring radius)
 * - Each blade has `length` and `thickness`
 * - The "inner" edge faces the center, the "outer" edge faces outward
 * - The cutting region is between the two blades of the scissor
 */
function computeBladeAngles(
  rot: number,
  ringRadius: number,
  bladeThickness: number,
  side: -1 | 1
): { innerAngle: number; outerAngle: number } {
  // The blade orientation: pointing outward from the pivot
  // Inner edge is at angle rot + side * (π/2 - smallOffset)
  // Outer edge is at angle rot + side * (π/2 + smallOffset)
  // This creates a "V" shape opening toward the center

  const baseAngle = rot + side * Math.PI / 2; // blades point generally outward

  // The blade has thickness - the inner/outer edges are offset by half the thickness
  const halfThickness = bladeThickness / 2;

  // Inner edge faces toward center, outer edge faces away
  const innerAngle = baseAngle - side * halfThickness / ringRadius;
  const outerAngle = baseAngle + side * halfThickness / ringRadius;

  return { innerAngle, outerAngle };
}

/**
 * Determine if a point (px, py) is inside the cutting region of a blade.
 * The cutting region is the area between the inner and outer edges of the blade,
 * at a distance from the pivot along the blade direction.
 */
function isInCuttingRegion(
  px: number,
  py: number,
  bx: number,
  by: number,
  bladeInnerAngle: number,
  bladeOuterAngle: number,
  bladeLength: number,
  bladeThickness: number
): boolean {
  // Vector from pivot to point
  const dx = px - bx;
  const dy = py - by;
  const distFromPivot = Math.hypot(dx, dy);

  if (distFromPivot > bladeLength + BALL_RADIUS) return false;
  if (distFromPivot < BALL_RADIUS) return false; // too close to pivot

  // Angle of point relative to pivot
  const pointAngle = Math.atan2(dy, dx);

  // Check if point angle is between the inner and outer blade edges
  // Normalize angles for comparison
  const normalizedInner = normAngle(bladeInnerAngle);
  const normalizedOuter = normAngle(bladeOuterAngle);

  // The cutting region spans from innerAngle to outerAngle
  // depending on which side the blade is on
  let inRange = false;

  if (normalizedInner < normalizedOuter) {
    inRange = angularDist(normalizedInner, pointAngle) < angularDist(normalizedInner, normalizedOuter);
  } else {
    // wraps around 2π
    inRange = angularDist(normalizedInner, pointAngle) + angularDist(pointAngle, normalizedOuter) > angularDist(normalizedInner, normalizedOuter) || angularDist(normalizedInner, pointAngle) < angularDist(normalizedInner, normalizedOuter);
  }

  // Also check radial distance - the blade has thickness
  const radialFactor = distFromPivot / bladeLength;
  const withinThickness = radialFactor >= 0.5 - 0.5 * bladeThickness / bladeLength && radialFactor <= 0.5 + 0.5 * bladeThickness / bladeLength;

  // The effective cutting area is closer to the blade tip (outer third)
  // but we allow the whole blade length for simplicity
  const inRadialBand = radialFactor >= 0.3 && radialFactor <= 1;

  return inRange && withinThickness && inRadialBand;
}

/**
 * Compute the cutting region for all scissors at the given rotation angle.
 * Returns an array of cutting regions, each defined by:
 * - pivot point (bx, by)
 * - inner and outer blade angles
 */
function computeAllCuttingRegions(
  rot: number,
  ringRadius: number,
  bladeCount: number,
  bladeLength: number,
  bladeThickness: number
) {
  const pivotRadius = ringRadius * 0.6; // blades are 60% inward from ring radius
  const cuttingRegions = [];

  // Distribute scissors evenly around the ring
  const angleStep = (Math.PI * 2) / bladeCount;

  for (let i = 0; i < bladeCount; i++) {
    const scissorRot = rot + (i * angleStep);
    const side = i % 2 === 0 ? 1 : -1; // alternate blade directions
    const { innerAngle, outerAngle } = computeBladeAngles(
      scissorRot, ringRadius, bladeThickness, side
    );

    const pivotAngle = scissorRot;
    const bx = Math.cos(pivotAngle) * pivotRadius;
    const by = Math.sin(pivotAngle) * pivotRadius;

    cuttingRegions.push({
      bx,
      by,
      innerAngle,
      outerAngle,
      bladeLength,
      bladeThickness,
    });
  }

  return cuttingRegions;
}

// ---------- Scissor Split Screen ----------

export function ScissorSplitScreen({
  ctx,
  sessionId,
  onExit,
}: {
  ctx: WebAppContext;
  sessionId: string;
  onExit: () => void;
}) {
  void ctx;
  void sessionId;
  useAudioScope();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const animationRef = useRef<number>(0);
  const ballsRef = useRef<Ball[]>([makeIdleBall(DEFAULT_SETTINGS.ballColor)]);
  const ringAngleRef = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  const settingsRef = useRef<ScissorSplitSettings>(DEFAULT_SETTINGS);
  const lastTimeRef = useRef(0);
  const escapedCountRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('idle');
  const [settings, setSettings] = useState<ScissorSplitSettings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(true);
  const [escapedCount, setEscapedCount] = useState(0);
  const [ballCountLive, setBallCountLive] = useState(1);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Keep idle ball colour in sync with the selected colour.
  useEffect(() => {
    if (phase === 'idle' && ballsRef.current.length > 0) {
      const c = settings.ballColor;
      ballsRef.current = ballsRef.current.map((b) => ({ ...b, color: c }));
    }
  }, [settings.ballColor, phase]);

  const stopToIdle = useCallback(() => {
    const s = settingsRef.current;
    ballsRef.current = [makeIdleBall(s.ballColor)];
    ringAngleRef.current = 0;
    escapedCountRef.current = 0;
    setEscapedCount(0);
    setBallCountLive(1);
    setPhase('idle');
    haptic('light');
  }, []);

  const startFromCenter = useCallback(() => {
    const s = settingsRef.current;
    const dir = Math.random() * Math.PI * 2;
    const speed = s.ballSpeed;
    ballsRef.current = [
      {
        x: 0,
        y: 0,
        vx: Math.cos(dir) * speed,
        vy: Math.sin(dir) * speed,
        color: s.ballColor,
        escaped: false,
        escapeTime: 0,
      },
    ];
    ringAngleRef.current = 0;
    escapedCountRef.current = 0;
    setEscapedCount(0);
    setBallCountLive(1);
    setPhase('running');
    haptic('light');
    if (s.soundEnabled) playSound('start');
  }, []);

  const reset = useCallback(() => {
    stopToIdle();
  }, [stopToIdle]);

  const update = useCallback((dt: number) => {
    const s = settingsRef.current;
    const balls = ballsRef.current;
    const container = containerRef.current;
    if (!container) return;

    const viewport = container.getBoundingClientRect();
    const cw = viewport.width;
    const ch = viewport.height;
    if (cw <= 0 || ch <= 0) return;

    const ringRadius = Math.min(cw, ch) * 0.38;
    const B = ringRadius - BALL_RADIUS;
    const gapSize = s.gapSize;
    const simSpeed = 1;

    const ringAngleStart = ringAngleRef.current;
    const rotationPerSecond = s.ringRotationSpeed * s.ringRotationDirection;
    ringAngleRef.current += rotationPerSecond * dt * simSpeed;

    // Compute all cutting regions for the current rotation
    const cuttingRegions = computeAllCuttingRegions(
      ringAngleRef.current,
      ringRadius,
      s.bladeCount,
      s.bladeLength,
      s.bladeThickness
    );

    const next: Ball[] = [];
    let anyEscaped = false;
    const now = performance.now();

    for (const ball of balls) {
      if (ball.escaped) {
        ball.x += ball.vx * dt * simSpeed;
        ball.y += ball.vy * dt * simSpeed;
        if (now - ball.escapeTime < ESCAPE_EFFECT_MS) next.push(ball);
        continue;
      }

      // Recover any ball that was left at/outside the collision radius by a
      // previous frame. Never allow an outward-moving ball to remain outside.
      let dist = Math.hypot(ball.x, ball.y);
      if (dist >= B) {
        const nx = dist > 1e-9 ? ball.x / dist : 1;
        const ny = dist > 1e-9 ? ball.y / dist : 0;
        const radialVelocity = ball.vx * nx + ball.vy * ny;
        const angle = Math.atan2(ball.y, ball.x);
        const ringAngleNow = normAngle(ringAngleStart);
        const currentlyInGap = angularDist(angle, ringAngleNow) < gapSize / 2;

        if (currentlyInGap && radialVelocity > 0) {
          // A ball already crossing the opening is allowed to leave.
          ball.x += ball.vx * dt * simSpeed;
          ball.y += ball.vy * dt * simSpeed;
          if (Math.hypot(ball.x, ball.y) > ringRadius + BALL_RADIUS) {
            ball.escaped = true;
            ball.escapeTime = now;
            escapedCountRef.current++;
            anyEscaped = true;
          }
          next.push(ball);
          continue;
        }

        if (radialVelocity > 0) {
          // Reflect immediately if numerical drift put the ball outside.
          ball.vx -= 2 * radialVelocity * nx;
          ball.vy -= 2 * radialVelocity * ny;
        }
        ball.x = nx * (B - 2.5);
        ball.y = ny * (B - 2.5);
      }

      const prevX = ball.x;
      const prevY = ball.y;
      const dx = ball.vx * dt * simSpeed;
      const dy = ball.vy * dt * simSpeed;
      const endX = prevX + dx;
      const endY = prevY + dy;

      // Swept collision against the circle. Since the ball starts inside,
      // the positive quadratic root is the first outward contact.
      const a = dx * dx + dy * dy;
      const b = 2 * (prevX * dx + prevY * dy);
      const c = prevX * prevX + prevY * prevY - B * B;
      const discriminant = b * b - 4 * a * c;

      let impactT = -1;
      if (a > 1e-12 && discriminant >= 0) {
        const sqrtD = Math.sqrt(discriminant);
        const t1 = (-b - sqrtD) / (2 * a);
        const t2 = (-b + sqrtD) / (2 * a);
        for (const t of [t1, t2]) {
          if (t < 0 || t > 1) continue;
          const px = prevX + dx * t;
          const py = prevY + dy * t;
          const pd = Math.hypot(px, py) || 1;
          const nx = px / pd;
          const ny = py / pd;
          if (ball.vx * nx + ball.vy * ny > 1e-7) {
            impactT = t;
            break;
          }
        }
      }

      if (impactT < 0) {
        ball.x = endX;
        ball.y = endY;
        next.push(ball);
        continue;
      }

      const impactX = prevX + dx * impactT;
      const impactY = prevY + dy * impactT;
      const impactDist = Math.hypot(impactX, impactY) || 1;
      const nx = impactX / impactDist;
      const ny = impactY / impactDist;
      const impactAngle = Math.atan2(impactY, impactX);
      const impactRingAngle = normAngle(
        ringAngleStart + rotationPerSecond * impactT * dt * simSpeed
      );
      const inGap = angularDist(impactAngle, impactRingAngle) < gapSize / 2;

      if (inGap) {
        // The opening is the only place where outward travel is permitted.
        ball.x = endX;
        ball.y = endY;
        if (Math.hypot(ball.x, ball.y) > ringRadius + BALL_RADIUS) {
          ball.escaped = true;
          ball.escapeTime = now;
          escapedCountRef.current++;
          anyEscaped = true;
        }
        next.push(ball);
        continue;
      }

      // === SCISSOR CUTTING DETECTION ===
      // Check if the ball passed through any cutting region
      let splitOccurred = false;

      for (const region of cuttingRegions) {
        // Check if the ball's impact point or trajectory passed through the cutting region
        // We check both the impact point and a small offset to catch fast-moving balls

        // 1. Check impact point
        if (isInCuttingRegion(
          impactX, impactY,
          region.bx, region.by,
          region.innerAngle, region.outerAngle,
          region.bladeLength, region.bladeThickness
        )) {
          // Ball hit the cutting region - split it!
          splitOccurred = true;
          break;
        }

        // 2. Check a point slightly ahead of the ball to catch fast-moving balls
        // that might pass through the cutting region between frames
        const futureX = impactX + ball.vx * dt * simSpeed * 2;
        const futureY = impactY + ball.vy * dt * simSpeed * 2;
        if (isInCuttingRegion(
          futureX, futureY,
          region.bx, region.by,
          region.innerAngle, region.outerAngle,
          region.bladeLength, region.bladeThickness
        )) {
          splitOccurred = true;
          break;
        }
      }

      if (splitOccurred) {
        // Split the ball into two with slightly different trajectories
        // Compute incoming speed before modifying velocity
        const incomingSpeed = Math.hypot(ball.vx, ball.vy) || s.ballSpeed;

        // Inward normal at the split point (pointing toward center)
        const inwardX = -nx;
        const inwardY = -ny;
        // Tangential direction (perpendicular to normal)
        const tx = -ny;
        const ty = nx;

        // Randomized rebound direction with strong inward component
        const randomAngle = (Math.random() * 2 - 1) * (Math.PI / 4); // -45° to +45° from inward direction
        const reboundSpeed = incomingSpeed * (0.8 + Math.random() * 0.4); // 80-120% variation
        const radialFactor = Math.cos(randomAngle);
        const tangentialFactor = Math.sin(randomAngle);

        // Original ball gets the randomized rebound
        ball.vx = inwardX * reboundSpeed * radialFactor + tx * reboundSpeed * tangentialFactor;
        ball.vy = inwardY * reboundSpeed * radialFactor + ty * reboundSpeed * tangentialFactor;

        // Strong positional correction inward
        const safeRadius = Math.max(0, B - 12);
        ball.x = nx * safeRadius;
        ball.y = ny * safeRadius;

        // Create two split children with small angular variations
        const splitAngle = 0.08; // ~4.6° individual variation
        for (const side of [-1, 1]) {
          const angle = randomAngle + side * splitAngle;
          const radial = reboundSpeed * Math.cos(angle);
          const tangent = reboundSpeed * Math.sin(angle);
          const spawnRadius = Math.max(0, B - 12);
          const tangentOffset = side * 2.5;

          next.push({
            x: nx * spawnRadius + tx * tangentOffset,
            y: ny * spawnRadius + ty * tangentOffset,
            vx: inwardX * radial + tx * tangent,
            vy: inwardY * radial + ty * tangent,
            color: ball.color,
            escaped: false,
            escapeTime: 0,
          });
        }

        // Play sound and haptic
        if (s.soundEnabled) playSound('metallicTap');
        haptic('light');

        // Skip adding the original ball to next - it's been split
        // Continue to next ball
        continue;
      }

      // Compute incoming speed before modifying velocity (for non-split case)
      const incomingSpeed = Math.hypot(ball.vx, ball.vy) || s.ballSpeed;

      // Inward normal (points toward center from collision point)
      const inwardX = -nx;
      const inwardY = -ny;
      // Tangential direction (perpendicular to normal)
      const tx = -ny;
      const ty = nx;

      // Randomized redirect: redirect ball away from wall with strong inward component
      const randomAngle = (Math.random() * 2 - 1) * (Math.PI / 4); // -45° to +45° from inward direction
      const reboundSpeed = incomingSpeed * (0.8 + Math.random() * 0.4);
      const tangentialFactor = Math.sin(randomAngle);
      const radialFactor = Math.cos(randomAngle);
      ball.vx = inwardX * reboundSpeed * radialFactor + tx * reboundSpeed * tangentialFactor;
      ball.vy = inwardY * reboundSpeed * radialFactor + ty * reboundSpeed * tangentialFactor;

      // Strong positional correction inward
      const safeRadius = Math.max(0, B - 12);
      ball.x = nx * safeRadius;
      ball.y = ny * safeRadius;

      if (s.soundEnabled) playSound('metallicTap');

      const activeQueued = next.reduce((count, item) => count + (item.escaped ? 0 : 1), 0);
      const ballIndex = balls.indexOf(ball);
      const activeRemaining = balls
        .slice(ballIndex + 1)
        .reduce((count, item) => count + (item.escaped ? 0 : 1), 0);

      if (activeQueued + activeRemaining + 2 <= MAX_BALLS) {
        // Keep the split effect, but use only a tiny fan around the direct
        // inward path. Both children retain at least 98% inward radial speed.
        const tx = -ny;
        const ty = nx;
        const splitAngle = 0.08;
        for (const side of [-1, 1]) {
          const angle = side * splitAngle;
          const radial = reboundSpeed * Math.cos(angle);
          const tangent = reboundSpeed * Math.sin(angle);
          const spawnRadius = Math.max(0, B - 12);
          const tangentOffset = side * 2.5;

          next.push({
            x: nx * spawnRadius + tx * tangentOffset,
            y: ny * spawnRadius + ty * tangentOffset,
            vx: inwardX * radial + tx * tangent,
            vy: inwardY * radial + ty * tangent,
            color: ball.color,
            escaped: false,
            escapeTime: 0,
          });
        }
      } else {
        // At the population cap, keep the original ball on the direct path.
        next.push(ball);
      }
    }

    ballsRef.current = next;
    setBallCountLive(next.filter((b) => !b.escaped).length);
    if (anyEscaped) {
      haptic('success');
      if (s.soundEnabled) playSound('win');
    }
    setEscapedCount(escapedCountRef.current);
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = container.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    if (w <= 0 || h <= 0) return;

    // Resize the backing store only when the element size changes.
    const pixelWidth = Math.round(w * dpr);
    const pixelHeight = Math.round(h * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }

    const ctx2 = canvas.getContext('2d');
    if (!ctx2) return;
    ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = w / 2;
    const cy = h / 2;

    // Fill most of the available short dimension while leaving a safe margin.
    const ringRadius = Math.min(w, h) * 0.38;
    const s = settingsRef.current;

    // Dark background
    ctx2.fillStyle = '#0a0e1a';
    ctx2.fillRect(0, 0, w, h);

    const grad = ctx2.createRadialGradient(cx, cy, 0, cx, cy, ringRadius * 1.5);
    grad.addColorStop(0, 'rgba(139, 92, 246, 0.08)');
    grad.addColorStop(1, 'rgba(10, 14, 26, 0)');
    ctx2.fillStyle = grad;
    ctx2.fillRect(0, 0, w, h);

    const gapSize = s.gapSize;
    const gapCenter = ringAngleRef.current;
    const startAngle = gapCenter + gapSize / 2;
    const endAngle = gapCenter + Math.PI * 2 - gapSize / 2;

    ctx2.strokeStyle = '#8b5cf6';
    ctx2.lineWidth = 3.63;
    ctx2.beginPath();
    ctx2.arc(cx, cy, ringRadius, startAngle, endAngle);
    ctx2.stroke();

    // Gap is genuinely transparent - nothing drawn, background shows through

    // Draw ball count counter below ring, with spacing so it does not overlap the ring
    const activeBallCount = ballsRef.current.filter((b) => !b.escaped).length;
    ctx2.fillStyle = '#e2e8f0';
    ctx2.font = 'bold 14px system-ui, -apple-system, sans-serif';
    ctx2.textAlign = 'center';
    ctx2.textBaseline = 'middle';
    const counterY = Math.min(cy + ringRadius + 18, h - 10);
    ctx2.fillText(`${activeBallCount}`, cx, counterY);

    for (const ball of ballsRef.current) {
      ctx2.fillStyle = ball.color;
      ctx2.beginPath();
      ctx2.arc(cx + ball.x, cy + ball.y, BALL_RADIUS, 0, Math.PI * 2);
      ctx2.fill();
    }
  }, []);

  const loop = useCallback((timestamp: number) => {
    if (phaseRef.current === 'running') {
      if (lastTimeRef.current === 0) lastTimeRef.current = timestamp;
      const dt = Math.min((timestamp - lastTimeRef.current) / 1000, 0.05);
      lastTimeRef.current = timestamp;
      update(dt);
    } else {
      lastTimeRef.current = 0;
    }
    draw();
    animationRef.current = requestAnimationFrame(loop);
  }, [update, draw]);

  useEffect(() => {
    animationRef.current = requestAnimationFrame(loop);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [loop]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Observe the actual simulation viewport.
    const observer = new ResizeObserver(() => {
      draw();
    });
    observer.observe(container);
    const raf = requestAnimationFrame(draw);

    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [draw, showSettings]);

  const handleSettingChange = (key: keyof ScissorSplitSettings, value: any) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    unlockAudio();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const dist = Math.hypot(x - cx, y - cy);
    if (dist <= 32) {
      if (phaseRef.current === 'idle') {
        startFromCenter();
      } else {
        stopToIdle();
      }
    }
  };

  return (
    <div
      className="flex min-w-0 flex-col overflow-hidden"
      style={{
        height: 'calc(100dvh - 112px)',
        minHeight: 380,
      }}
    >
      <div className="flex shrink-0 items-center justify-between">
        <button onClick={onExit} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-300 active:scale-95" aria-label="Back to lobby">
          ← Lobby
        </button>
        <button onClick={() => setShowSettings((v) => !v)} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-300 active:scale-95">
          {showSettings ? '⚙️ Hide' : '⚙️ Settings'}
        </button>
        <button onClick={reset} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-rose-300 active:scale-95" aria-label="Reset">
          ↻ Reset
        </button>
      </div>

      {showSettings ? (
        <div className="max-h-[42%] min-h-0 shrink-0 overflow-y-auto rounded-3xl bg-panel p-4 shadow-card space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Balls</span>
            <span className="text-sm font-bold text-neon-cyan">{ballCountLive} | escaped {escapedCount}</span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ball speed</label>
              <span className="text-xs font-bold text-white">{settings.ballSpeed}</span>
            </div>
            <input type="range" min="100" max="400" step="10" value={settings.ballSpeed}
              onChange={(e) => handleSettingChange('ballSpeed', parseInt(e.target.value))}
              className="w-full" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ring rotation speed</label>
              <span className="text-xs font-bold text-white">{settings.ringRotationSpeed.toFixed(1)}</span>
            </div>
            <input type="range" min="0" max="3" step="0.1" value={settings.ringRotationSpeed}
              onChange={(e) => handleSettingChange('ringRotationSpeed', parseFloat(e.target.value))}
              className="w-full" />
          </div>

          <div className="flex items-center justify-between">
            <label className="text-xs text-slate-400">Ring direction</label>
            <button onClick={() => handleSettingChange('ringRotationDirection', settings.ringRotationDirection === 1 ? -1 : 1)}
              className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95">
              {settings.ringRotationDirection === 1 ? '↻ Clockwise' : '↺ Counter'}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Gap size</label>
              <span className="text-xs font-bold text-white">{(settings.gapSize * 57.3).toFixed(0)}°</span>
            </div>
            <input type="range" min="0.2" max="1.0" step="0.05" value={settings.gapSize}
              onChange={(e) => handleSettingChange('gapSize', parseFloat(e.target.value))}
              className="w-full" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Blade Count</label>
              <span className="text-xs font-bold text-white">{settings.bladeCount}</span>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => handleSettingChange('bladeCount', Math.max(1, settings.bladeCount - 1))}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-white active:scale-95"
                aria-label="Decrease blade count">
                −
              </button>
              <span className="text-xs font-bold text-slate-400">({(settings.bladeCount - 1) * 2} blades)</span>
              <button onClick={() => handleSettingChange('bladeCount', settings.bladeCount + 1)}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-white active:scale-95"
                aria-label="Increase blade count">
                +
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">Each scissor has 2 blades. More blades = more cutting regions.</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Blade length</label>
              <span className="text-xs font-bold text-white">{settings.bladeLength}</span>
            </div>
            <input type="range" min="50" max="200" step="10" value={settings.bladeLength}
              onChange={(e) => handleSettingChange('bladeLength', parseInt(e.target.value))}
              className="w-full" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Blade thickness</label>
              <span className="text-xs font-bold text-white">{settings.bladeThickness}</span>
            </div>
            <input type="range" min="5" max="30" step="1" value={settings.bladeThickness}
              onChange={(e) => handleSettingChange('bladeThickness', parseInt(e.target.value))}
              className="w-full" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ball colour</label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => handleSettingChange('ballColor', c)}
                  aria-label={`Ball colour ${c}`}
                  className={`h-7 w-7 rounded-full border-2 transition-transform active:scale-90 ${settings.ballColor.toLowerCase() === c.toLowerCase() ? 'border-white scale-110' : 'border-transparent'}`}
                  style={{ background: c }}
                />
              ))}
              <label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full border border-dashed border-white/40 active:scale-90"
                style={{ background: 'conic-gradient(#ff5f6d, #ffc371, #f9f871, #6ee7b7, #5eead4, #60a5fa, #a78bfa, #f472b6, #ff5f6d)' }}
                title="Custom colour">
                <input
                  type="color"
                  value={settings.ballColor}
                  onChange={(e) => handleSettingChange('ballColor', e.target.value)}
                  aria-label="Custom ball colour"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-black text-white drop-shadow">+</span>
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Sound</label>
              <button
                type="button"
                onClick={() => {
                  const next = !settings.soundEnabled;
                  handleSettingChange('soundEnabled', next);
                  setMuted(!next);
                }}
                className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95">
                {settings.soundEnabled ? '🔊 On' : '🔇 Muted'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex min-h-[220px] min-w-0 flex-1 items-stretch justify-stretch overflow-hidden">
        <div ref={containerRef} className="relative h-full min-h-[220px] w-full min-w-0 flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            className="absolute inset-0 block h-full w-full rounded-2xl"
            style={{ touchAction: 'none' }}
            onPointerDown={handleCanvasPointerDown}
          />
        </div>
      </div>
    </div>
  );
}