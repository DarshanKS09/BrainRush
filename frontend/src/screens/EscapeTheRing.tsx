import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { playSound, useAudioScope } from '../audio';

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

type Settings = {
  ballSpeed: number;
  ringRotationSpeed: number;
  ringRotationDirection: 1 | -1;
  gapSize: number; // radians
  ballColor: string;
  soundEnabled: boolean;
};

const DEFAULT_SETTINGS: Settings = {
  ballSpeed: 200,
  ringRotationSpeed: 1.0,
  ringRotationDirection: 1,
  gapSize: 0.4,
  ballColor: '#22d3ee',
  soundEnabled: true,
};

const COLOR_PRESETS = ['#22d3ee', '#8b5cf6', '#e879f9', '#fbbf24', '#34d399', '#f87171', '#ffffff', '#f472b6'];
const BALL_RADIUS = 6;
const MAX_BALLS = 150;
const ESCAPE_EFFECT_MS = 600;
const SPLIT_SPREAD = 0.68; // radians: wide fan so split balls don't travel as a tight pack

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

export function EscapeTheRingScreen({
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
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const lastTimeRef = useRef(0);
  const escapedCountRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('idle');
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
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
    // Use the simulation viewport, not the canvas backing-store dimensions.
    // The container has a real minimum height, so this remains measurable
    // even when its parent is a flex layout.
    const viewport = container.getBoundingClientRect();
    const cw = viewport.width;
    const ch = viewport.height;
    if (cw <= 0 || ch <= 0) return;
    const ringRadius = Math.min(cw, ch) * 0.38;
    const gapSize = s.gapSize;
    const simSpeed = 1;

    // Save the ring angle before increment, then update after processing.
    const ringAngleStart = ringAngleRef.current;
    ringAngleRef.current += s.ringRotationSpeed * s.ringRotationDirection * dt * simSpeed;

    const B = ringRadius - BALL_RADIUS; // collision boundary for ball centre

    const next: Ball[] = [];
    let anyEscaped = false;

    for (const ball of balls) {
      if (ball.escaped) {
        ball.x += ball.vx * dt * simSpeed;
        ball.y += ball.vy * dt * simSpeed;
        if (performance.now() - ball.escapeTime < ESCAPE_EFFECT_MS) {
          next.push(ball);
        }
        // else: gone permanently
        continue;
      }

      const prevX = ball.x;
      const prevY = ball.y;
      const newX = prevX + ball.vx * dt * simSpeed;
      const newY = prevY + ball.vy * dt * simSpeed;

      const prevDist = Math.hypot(prevX, prevY);

      // If ball is strictly outside the collision boundary, skip wall collision.
      // Balls that passed through the gap or were repositioned inside will have prevDist < B.
      if (prevDist > B) {
        // No wall collision; just move ball.
        ball.x = newX;
        ball.y = newY;
        // Check if fully escaped
        const newDist = Math.hypot(ball.x, ball.y);
        if (newDist > ringRadius + BALL_RADIUS) {
          ball.escaped = true;
          ball.escapeTime = performance.now();
          escapedCountRef.current++;
          anyEscaped = true;
        }
        next.push(ball);
        continue;
      }

      // prevDist <= B: ball inside or at the collision boundary.
      // Perform swept-circle collision detection against the boundary radius B.
      const dx = newX - prevX;
      const dy = newY - prevY;
      const a = dx * dx + dy * dy;

      let hit = false;
      let impactX = 0;
      let impactY = 0;
      let impactT = -1;

      if (a > 1e-12) {
        const b = 2 * (prevX * dx + prevY * dy);
        const c = prevX * prevX + prevY * prevY - B * B;
        const disc = b * b - 4 * a * c;

        if (disc >= 0) {
          const sqrtDisc = Math.sqrt(disc);
          const t1 = (-b - sqrtDisc) / (2 * a);
          const t2 = (-b + sqrtDisc) / (2 * a);

          // Find the smallest t in [0,1] where the ball is moving outward.
          for (const t of [t1, t2]) {
            if (t >= 0 && t <= 1) {
              const px = prevX + t * dx;
              const py = prevY + t * dy;
              const pd = Math.hypot(px, py) || 1;
              const nx = px / pd; // outward radial normal
              const ny = py / pd;
              const dot = ball.vx * nx + ball.vy * ny;
              if (dot > 0) {
                // Collision detected at this impact point.
                impactT = t;
                impactX = px;
                impactY = py;
                hit = true;
                break;
              }
            }
          }
        }
      }

      if (hit) {
        // Compute impact angle and gap at impact time.
        const impactAngle = Math.atan2(impactY, impactX);
        // Ring angle at impact time: start + rotation * t * dt
        const rotInc = s.ringRotationSpeed * s.ringRotationDirection * impactT * dt * simSpeed;
        const impactRingAngle = normAngle(ringAngleStart + rotInc);
        const inGap = angularDist(impactAngle, impactRingAngle) < gapSize / 2;

        if (inGap) {
          // Let the ball pass through the gap.
          ball.x = newX;
          ball.y = newY;
          const newDist = Math.hypot(ball.x, ball.y);
          // Check if fully escaped.
          if (newDist > ringRadius + BALL_RADIUS) {
            ball.escaped = true;
            ball.escapeTime = performance.now();
            escapedCountRef.current++;
            anyEscaped = true;
          }
          next.push(ball);
        } else {
          // Solid wall: bounce.
          // Normal at impact point (unit outward).
          const impactDist = Math.hypot(impactX, impactY) || 1;
          const nx = impactX / impactDist;
          const ny = impactY / impactDist;

          // Reflect velocity using exact vector reflection formula.
          const dot = ball.vx * nx + ball.vy * ny;
          if (dot > 0) {
            ball.vx = ball.vx - 2 * dot * nx;
            ball.vy = ball.vy - 2 * dot * ny;
          }
          // Ensure inward radial component after bounce.
          // After reflection, radial component should be -dot (inward).
          // Correct if somehow still outward due to floating point.
          const radialCheck = ball.vx * nx + ball.vy * ny;
          if (radialCheck > 0) {
            // Still moving outward; force inward radial component.
            ball.vx = -ball.vx;
            ball.vy = -ball.vy;
          }
          // Small epsilon to push ball inside the collision boundary.
          // Use penetration depth to ensure ball is firmly inside.
          const penetration = Math.max(0, Math.hypot(ball.x, ball.y) - B);
          const eps = Math.max(1.0, penetration * 2 + 2);
          ball.x = nx * (B - eps);
          ball.y = ny * (B - eps);

          // Metallic tap on solid boundary collision.
          if (s.soundEnabled) playSound('metallicTap');

          // Split into 2 if under cap.
          const speed = Math.hypot(ball.vx, ball.vy) || s.ballSpeed;
          const baseAngle = Math.atan2(ball.vy, ball.vx);

          // Count active balls: already queued in next + remaining in current balls after this one.
          const activeQueued = next.reduce((count, item) => count + (item.escaped ? 0 : 1), 0);
          const ballIndex = balls.indexOf(ball);
          const activeRemaining = balls
            .slice(ballIndex + 1)
            .reduce((count, item) => count + (item.escaped ? 0 : 1), 0);

          if (activeQueued + activeRemaining + 2 <= MAX_BALLS) {
            const nxTangent = -ny;
            const nyTangent = nx;
            for (const side of [-1, 1]) {
              const angleJitter = (Math.random() - 0.5) * 0.22;
              const speedVariation = 0.94 + Math.random() * 0.12;
              // Base split angle with spread; ensure inward radial component.
              let a = baseAngle + side * SPLIT_SPREAD + angleJitter;
              // Adjust split angle to ensure inward radial component.
              const splitRadial = -Math.cos(a);
              if (splitRadial > 0) {
                // Split ball would move outward; reflect to inward.
                a = Math.PI + a; // flip direction
              }
              const tangentOffset = side * 2.5;
              next.push({
                x: ball.x + nxTangent * tangentOffset,
                y: ball.y + nyTangent * tangentOffset,
                vx: Math.cos(a) * speed * speedVariation,
                vy: Math.sin(a) * speed * speedVariation,
                color: ball.color,
                escaped: false,
                escapeTime: 0,
              });
            }
          } else {
            // At the population limit, keep the reflected ball instead of creating more balls.
            next.push(ball);
          }
        }
      } else {
        // No collision this frame; just move ball.
        ball.x = newX;
        ball.y = newY;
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

    // Resize the backing store only when the element size changes. Resizing
    // it on every animation frame clears the canvas and causes layout churn.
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
    // The ring stays exactly centered in the real simulation container.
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

    // Observe the actual simulation viewport. This catches flex-layout changes
    // when settings are hidden/shown, as well as orientation and window changes.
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

  const handleSettingChange = (key: keyof Settings, value: any) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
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
        // This screen starts below the BrainRush header and must occupy the
        // remaining viewport; h-full alone collapses when an ancestor has
        // auto height, leaving the canvas stuck at its 220px minimum.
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

          <div className="flex items-center justify-between">
            <label className="text-xs text-slate-400">Sound</label>
            <button
              type="button"
              onClick={() => handleSettingChange('soundEnabled', !settings.soundEnabled)}
              className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95">
              {settings.soundEnabled ? '🔊 On' : '🔇 Muted'}
            </button>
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