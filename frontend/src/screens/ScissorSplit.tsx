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
  cutCooldown: number;
};

type ScissorSplitSettings = {
  ballSpeed: number;
  ringRotationSpeed: number;
  ringRotationDirection: 1 | -1;
  ballColor: string;
  soundEnabled: boolean;
  bladeCount: number; // number of scissor units
  bladeLength: number; // length of each blade
  bladeThickness: number; // thickness/width of blades
  bladeSpeed: number; // angular speed of counter-rotating blades (rad/s)
  ballRadius: number; // radius of each ball in pixels
};

const DEFAULT_SETTINGS: ScissorSplitSettings = {
  ballSpeed: 200,
  ringRotationSpeed: 1.0,
  ringRotationDirection: 1,
  ballColor: '#22d3ee',
  soundEnabled: true,
  bladeCount: 1,
  bladeLength: 150,
  bladeThickness: 15,
  bladeSpeed: 2.2,
  ballRadius: 6,
};

// Color presets for balls
const COLOR_PRESETS = ['#22d3ee', '#8b5cf6', '#e879f9', '#fbbf24', '#34d399', '#f87171', '#ffffff', '#f472b6'];
const MAX_BALLS = 5000;
const CUT_COOLDOWN_SECONDS = 0.28;

// ---------- Utility functions ----------

function makeIdleBall(color: string): Ball {
  return { x: 0, y: 0, vx: 0, vy: 0, color, cutCooldown: 0 };
}

// ---------- Counter-rotating scissor geometry ----------

type BladeSegment = { ax: number; ay: number; bx: number; by: number; angle: number };

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return { distance: Math.hypot(px - qx, py - qy), x: qx, y: qy };
}

function getBladeSegments(angle: number, count: number, length: number): BladeSegment[] {
  const segments: BladeSegment[] = [];
  const safeCount = Math.max(1, Math.min(12, Math.floor(count)));
  // Each scissor pair has two independent blades. One rotates clockwise,
  // the other counter-clockwise. Extra pairs receive evenly spaced phases.
  for (let i = 0; i < safeCount; i++) {
    const phase = (Math.PI * i) / safeCount;
    const a1 = phase + angle;
    const a2 = phase - angle;
    for (const a of [a1, a2]) {
      const dx = Math.cos(a) * length;
      const dy = Math.sin(a) * length;
      segments.push({ ax: -dx, ay: -dy, bx: dx, by: dy, angle: a });
    }
  }
  return segments;
}

function drawMetalBlade(ctx: CanvasRenderingContext2D, blade: BladeSegment, thickness: number) {
  const { ax, ay, bx, by } = blade;
  // A rounded metallic blade with a bright edge and darker underside.
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(35, 42, 60, 0.95)';
  ctx.lineWidth = thickness + 4;
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  const metal = ctx.createLinearGradient(ax, ay, bx, by);
  metal.addColorStop(0, '#68738c');
  metal.addColorStop(0.22, '#e7edf8');
  metal.addColorStop(0.5, '#9ba8c0');
  metal.addColorStop(0.78, '#edf2fb');
  metal.addColorStop(1, '#68738c');
  ctx.strokeStyle = metal;
  ctx.lineWidth = thickness;
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.lineWidth = Math.max(1, thickness * 0.12);
  ctx.beginPath(); ctx.moveTo(ax * 0.92, ay * 0.92); ctx.lineTo(bx * 0.92, by * 0.92); ctx.stroke();
  ctx.restore();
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
  const scissorAngleRef = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  const settingsRef = useRef<ScissorSplitSettings>(DEFAULT_SETTINGS);
  const lastTimeRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('idle');
  const [settings, setSettings] = useState<ScissorSplitSettings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(true);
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
    scissorAngleRef.current = 0;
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
        cutCooldown: 0,
      },
    ];
    ringAngleRef.current = 0;
    scissorAngleRef.current = 0;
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
    const ballRadius = Math.max(3, Math.min(18, s.ballRadius));
    const boundary = ringRadius - ballRadius;
    const simDt = Math.min(dt, 0.05);
    const ringOmega = s.ringRotationSpeed * s.ringRotationDirection;
    ringAngleRef.current += ringOmega * simDt;

    // Counter-rotating scissors are independent of the ring. The angular
    // separation changes continuously because the two blades move oppositely.
    const scissorStart = scissorAngleRef.current;
    const scissorOmega = s.bladeSpeed;
    scissorAngleRef.current += scissorOmega * simDt;
    const bladeLength = Math.min(s.bladeLength, ringRadius * 0.88);
    const bladeHalfWidth = Math.max(3, s.bladeThickness * 0.5);

    const next: Ball[] = [];

    for (const ball of balls) {
      ball.cutCooldown = Math.max(0, ball.cutCooldown - simDt);

      const prevX = ball.x;
      const prevY = ball.y;
      const dx = ball.vx * simDt;
      const dy = ball.vy * simDt;
      const endX = prevX + dx;
      const endY = prevY + dy;

      // A ball is cut ONLY when it is simultaneously contacted by BOTH
      // blades of the same scissor pair. Touching one blade is not a cut.
      // Sample both the ball path and blade rotation to avoid tunnelling.
      let cutAt: { x: number; y: number; bladeAngle: number } | null = null;
      const travel = Math.hypot(dx, dy);
      const samples = Math.max(4, Math.min(24, Math.ceil(travel / Math.max(2, ballRadius * 0.5))));
      const contactLimit = ballRadius + bladeHalfWidth;
      const hubClearance = Math.max(10, s.bladeThickness * 0.9) + ballRadius * 0.35;
      for (let sample = 1; sample <= samples && !cutAt && ball.cutCooldown <= 0; sample++) {
        const t = sample / samples;
        const px = prevX + dx * t;
        const py = prevY + dy * t;
        const frameAngle = scissorStart + scissorOmega * simDt * t;
        const blades = getBladeSegments(frameAngle, s.bladeCount, bladeLength);

        // getBladeSegments returns two consecutive blades for each pair.
        for (let pair = 0; pair < blades.length; pair += 2) {
          const bladeA = blades[pair];
          const bladeB = blades[pair + 1];
          if (!bladeA || !bladeB) continue;

          const hitA = distanceToSegment(px, py, bladeA.ax, bladeA.ay, bladeA.bx, bladeA.by);
          if (hitA.distance > contactLimit) continue;

          const hitB = distanceToSegment(px, py, bladeB.ax, bladeB.ay, bladeB.bx, bladeB.by);
          if (hitB.distance > contactLimit) continue;

          // Both blades must touch the same ball at the same sampled instant.
          // Ignore the central pivot: it is a joint, not a cutting edge.
          const contactRadius = Math.hypot(px, py);
          if (contactRadius < hubClearance) continue;

          // Require the ball to be in the shared cutting zone, not merely
          // touching two unrelated blades from different scissor pairs.
          const avgAngle = Math.atan2(
            Math.sin(bladeA.angle) + Math.sin(bladeB.angle),
            Math.cos(bladeA.angle) + Math.cos(bladeB.angle),
          );
          cutAt = { x: px, y: py, bladeAngle: avgAngle };
          break;
        }
      }

      if (cutAt && next.length < MAX_BALLS - 1) {
        const incomingSpeed = Math.hypot(ball.vx, ball.vy) || s.ballSpeed;
        // Push the two pieces away from the moving blade, with a little
        // randomized spread so they do not overlap or immediately re-cut.
        const bladeNormalAngle = cutAt.bladeAngle + Math.PI / 2;
        const baseAngle = bladeNormalAngle + (Math.random() - 0.5) * 0.7;
        const speed = incomingSpeed * (0.9 + Math.random() * 0.2);
        const spawnOffset = ballRadius + bladeHalfWidth + 2;
        for (const side of [-1, 1]) {
          const a = baseAngle + side * (0.16 + Math.random() * 0.12);
          const vx = Math.cos(a) * speed;
          const vy = Math.sin(a) * speed;
          next.push({
            x: cutAt.x + Math.cos(a) * spawnOffset,
            y: cutAt.y + Math.sin(a) * spawnOffset,
            vx, vy, color: ball.color, cutCooldown: CUT_COOLDOWN_SECONDS,
          });
        }
        if (s.soundEnabled) playSound('metallicTap');
        haptic('light');
        continue;
      }

      // Outer-ring collision is bounce-only. It never splits or escapes.
      const a = dx * dx + dy * dy;
      const qb = 2 * (prevX * dx + prevY * dy);
      const qc = prevX * prevX + prevY * prevY - boundary * boundary;
      const disc = qb * qb - 4 * a * qc;
      let impactT = -1;
      if (a > 1e-12 && disc >= 0) {
        const root = Math.sqrt(disc);
        for (const t of [(-qb - root) / (2 * a), (-qb + root) / (2 * a)]) {
          if (t >= 0 && t <= 1) {
            const ix = prevX + dx * t;
            const iy = prevY + dy * t;
            const id = Math.hypot(ix, iy) || 1;
            if ((ball.vx * ix + ball.vy * iy) / id > 0) { impactT = t; break; }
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
      // The ring is completely closed: every outer-wall contact is a bounce.
      // Wall collisions NEVER split, duplicate, or remove a ball.
      const radialVelocity = ball.vx * nx + ball.vy * ny;
      if (radialVelocity > 0) {
        ball.vx -= 2 * radialVelocity * nx;
        ball.vy -= 2 * radialVelocity * ny;
      }
      ball.x = nx * (boundary - 1.5);
      ball.y = ny * (boundary - 1.5);
      if (s.soundEnabled) playSound('metallicTap');
      next.push(ball);
    }

    ballsRef.current = next;
    setBallCountLive(next.length);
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
    const pixelWidth = Math.round(w * dpr);
    const pixelHeight = Math.round(h * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const c = canvas.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = w / 2;
    const cy = h / 2;
    const ringRadius = Math.min(w, h) * 0.38;
    const s = settingsRef.current;
    const ballRadius = Math.max(3, Math.min(18, s.ballRadius));
    c.fillStyle = '#0a0e1a';
    c.fillRect(0, 0, w, h);
    const glow = c.createRadialGradient(cx, cy, 0, cx, cy, ringRadius * 1.5);
    glow.addColorStop(0, 'rgba(139,92,246,0.08)');
    glow.addColorStop(1, 'rgba(10,14,26,0)');
    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);

    // Fully closed outer ring: every wall contact bounces the ball inward.
    c.strokeStyle = '#8b5cf6';
    c.lineWidth = 3.6;
    c.beginPath();
    c.arc(cx, cy, ringRadius, 0, Math.PI * 2);
    c.stroke();

    // Draw counter-rotating blades at the centre, matching the reference video.
    c.save();
    c.translate(cx, cy);
    const bladeLength = Math.min(s.bladeLength, ringRadius * 0.88);
    const blades = getBladeSegments(scissorAngleRef.current, s.bladeCount, bladeLength);
    for (const blade of blades) drawMetalBlade(c, blade, s.bladeThickness);
    // Central pivot cap over the crossing blades.
    const hub = c.createRadialGradient(-3, -3, 1, 0, 0, Math.max(9, s.bladeThickness * 0.9));
    hub.addColorStop(0, '#f8fafc');
    hub.addColorStop(0.35, '#aeb9ce');
    hub.addColorStop(0.75, '#59657d');
    hub.addColorStop(1, '#252d40');
    c.fillStyle = hub;
    c.beginPath(); c.arc(0, 0, Math.max(7, s.bladeThickness * 0.62), 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.65)'; c.lineWidth = 1.2;
    c.beginPath(); c.arc(0, 0, Math.max(3, s.bladeThickness * 0.22), 0, Math.PI * 2); c.stroke();
    c.restore();

    for (const ball of ballsRef.current) {
      c.fillStyle = ball.color;
      c.shadowColor = ball.color;
      c.shadowBlur = 7;
      c.beginPath(); c.arc(cx + ball.x, cy + ball.y, ballRadius, 0, Math.PI * 2); c.fill();
      c.shadowBlur = 0;
    }

    const activeBallCount = ballsRef.current.length;
    c.fillStyle = '#e2e8f0';
    c.font = 'bold 14px system-ui, -apple-system, sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(`${activeBallCount}`, cx, Math.min(cy + ringRadius + 18, h - 10));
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
            <span className="text-sm font-bold text-neon-cyan">{ballCountLive}</span>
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
              <label className="text-xs text-slate-400">Blade Count (scissor pairs)</label>
              <span className="text-xs font-bold text-white">{settings.bladeCount}</span>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => handleSettingChange('bladeCount', Math.max(1, settings.bladeCount - 1))}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-white active:scale-95"
                aria-label="Decrease blade count">
                −
              </button>
              <span className="text-xs font-bold text-slate-400">({settings.bladeCount * 2} blades)</span>
              <button onClick={() => handleSettingChange('bladeCount', Math.min(12, settings.bladeCount + 1))}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-white active:scale-95"
                aria-label="Increase blade count">
                +
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">Each pair has two blades rotating in opposite directions.</p>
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
              <label className="text-xs text-slate-400">Blade movement speed</label>
              <span className="text-xs font-bold text-white">{settings.bladeSpeed.toFixed(1)} rad/s</span>
            </div>
            <input type="range" min="0.2" max="8" step="0.1" value={settings.bladeSpeed}
              onChange={(e) => handleSettingChange('bladeSpeed', parseFloat(e.target.value))}
              className="w-full" />
            <p className="mt-1 text-xs text-slate-400">Controls how quickly the two blades rotate in opposite directions.</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ball size</label>
              <span className="text-xs font-bold text-white">{settings.ballRadius} px</span>
            </div>
            <input type="range" min="3" max="18" step="1" value={settings.ballRadius}
              onChange={(e) => handleSettingChange('ballRadius', parseInt(e.target.value))}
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