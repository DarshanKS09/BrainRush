import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { playSound, useAudioScope } from '../audio';

type Phase = 'idle' | 'running' | 'paused';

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
  ballCount: number;
  ballSpeed: number;
  ringRotationSpeed: number;
  ringRotationDirection: 1 | -1;
  gapSize: number; // radians
  ballColor: string;
  soundEnabled: boolean;
};

const DEFAULT_SETTINGS: Settings = {
  ballCount: 5,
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
const SPLIT_SPREAD = 0.25; // radians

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
  const ballsRef = useRef<Ball[]>([]);
  const ringAngleRef = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  const lastTimeRef = useRef(0);
  const escapedCountRef = useRef(0);

  const [phase, setPhase] = useState<Phase>('idle');
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(true);
  const [escapedCount, setEscapedCount] = useState(0);
  const [ballCountLive, setBallCountLive] = useState(DEFAULT_SETTINGS.ballCount);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const initBalls = useCallback(() => {
    const s = settingsRef.current;
    const balls: Ball[] = [];
    for (let i = 0; i < s.ballCount; i++) {
      const angle = (Math.PI * 2 * i) / s.ballCount;
      const r = 40;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const speed = s.ballSpeed;
      const dirAngle = Math.random() * Math.PI * 2;
      balls.push({
        x,
        y,
        vx: Math.cos(dirAngle) * speed,
        vy: Math.sin(dirAngle) * speed,
        color: s.ballColor,
        escaped: false,
        escapeTime: 0,
      });
    }
    ballsRef.current = balls;
    ringAngleRef.current = 0;
    escapedCountRef.current = 0;
    setEscapedCount(0);
    setBallCountLive(s.ballCount);
  }, []);

  const start = useCallback(() => {
    initBalls();
    setPhase('running');
    haptic('light');
    if (settingsRef.current.soundEnabled) playSound('start');
  }, [initBalls]);

  const pause = useCallback(() => {
    setPhase('paused');
  }, []);

  const resume = useCallback(() => {
    setPhase('running');
  }, []);

  const reset = useCallback(() => {
    setPhase('idle');
    initBalls();
  }, [initBalls]);

  const update = useCallback((dt: number) => {
    const s = settingsRef.current;
    const balls = ballsRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.width / dpr;
    const ch = canvas.height / dpr;
    const cx = cw / 2;
    const cy = ch / 2;
    const ringRadius = Math.min(cx, cy) * 0.65;
    const gapSize = s.gapSize;
    const simSpeed = 1;

    ringAngleRef.current += s.ringRotationSpeed * s.ringRotationDirection * dt * simSpeed;

    const gapCenter = ringAngleRef.current;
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
      ball.x += ball.vx * dt * simSpeed;
      ball.y += ball.vy * dt * simSpeed;

      const dist = Math.hypot(ball.x, ball.y);
      const ballAngle = Math.atan2(ball.y, ball.x);
      const prevDist = Math.hypot(prevX, prevY);

      // Determine the angle at which the ball crossed the ring (for gap accuracy)
      let crossAngle = ballAngle;
      let crossed = false;
      if (prevDist < ringRadius && dist >= ringRadius) {
        const dx = ball.x - prevX;
        const dy = ball.y - prevY;
        const a = dx * dx + dy * dy;
        const b = 2 * (prevX * dx + prevY * dy);
        const c = prevX * prevX + prevY * prevY - ringRadius * ringRadius;
        const disc = b * b - 4 * a * c;
        if (disc >= 0 && a > 0) {
          const sqrt = Math.sqrt(disc);
          const t1 = (-b - sqrt) / (2 * a);
          const t2 = (-b + sqrt) / (2 * a);
          let t = -1;
          for (const cand of [t1, t2]) {
            if (cand >= 0 && cand <= 1) { t = cand; break; }
          }
          if (t >= 0) {
            const cxp = prevX + t * dx;
            const cyp = prevY + t * dy;
            crossAngle = Math.atan2(cyp, cxp);
            crossed = true;
          }
        }
      }

      // Collision with ring boundary
      if (dist + BALL_RADIUS >= ringRadius) {
        const testAngle = crossed ? crossAngle : ballAngle;
        const inGap = angularDist(testAngle, gapCenter) < gapSize / 2;

        if (inGap) {
          // Allow passage; escape when fully outside
          if (dist > ringRadius + BALL_RADIUS) {
            ball.escaped = true;
            ball.escapeTime = performance.now();
            escapedCountRef.current++;
            anyEscaped = true;
            next.push(ball);
          } else {
            next.push(ball);
          }
        } else {
          // Solid wall: bounce
          const nx = crossed ? Math.cos(crossAngle) : (dist > 0 ? ball.x / dist : 1);
          const ny = crossed ? Math.sin(crossAngle) : (dist > 0 ? ball.y / dist : 0);
          const dot = ball.vx * nx + ball.vy * ny;
          if (dot > 0) {
            ball.vx -= 2 * dot * nx;
            ball.vy -= 2 * dot * ny;
          }
          // Push back inside
          ball.x = nx * (ringRadius - BALL_RADIUS - 1);
          ball.y = ny * (ringRadius - BALL_RADIUS - 1);

          // Metallic tap on solid boundary collision
          if (s.soundEnabled) playSound('metallicTap');

          // Split into 2 if under cap
          const speed = Math.hypot(ball.vx, ball.vy) || s.ballSpeed;
          const baseAngle = Math.atan2(ball.vy, ball.vx);

          if (next.length + 2 <= MAX_BALLS) {
            for (const off of [-SPLIT_SPREAD, SPLIT_SPREAD]) {
              const a = baseAngle + off;
              next.push({
                x: ball.x,
                y: ball.y,
                vx: Math.cos(a) * speed,
                vy: Math.sin(a) * speed,
                color: ball.color,
                escaped: false,
                escapeTime: 0,
              });
            }
          } else {
            next.push(ball);
          }
        }
      } else {
        next.push(ball);
      }

    }

    ballsRef.current = next;
    setBallCountLive(next.filter((b) => !b.escaped).length + next.filter((b) => b.escaped).length);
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
    const h = Math.min(rect.width, window.innerHeight * 0.6);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';

    const ctx2 = canvas.getContext('2d');
    if (!ctx2) return;
    ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = w / 2;
    const cy = h / 2;
    const ringRadius = Math.min(cx, cy) * 0.65;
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
    ctx2.lineWidth = 3;
    ctx2.beginPath();
    ctx2.arc(cx, cy, ringRadius, startAngle, endAngle);
    ctx2.stroke();

    ctx2.strokeStyle = '#22d3ee';
    ctx2.lineWidth = 4;
    ctx2.beginPath();
    ctx2.arc(cx, cy, ringRadius, gapCenter - gapSize / 2, gapCenter + gapSize / 2);
    ctx2.stroke();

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
    const handleResize = () => draw();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [draw]);

  const handleSettingChange = (key: keyof Settings, value: any) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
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

      {showSettings && (
        <div className="rounded-3xl bg-panel p-4 shadow-card space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Balls</span>
            <span className="text-sm font-bold text-neon-cyan">{ballCountLive} | escaped {escapedCount}</span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ball count</label>
              <span className="text-xs font-bold text-white">{settings.ballCount}</span>
            </div>
            <input type="range" min="1" max="10" value={settings.ballCount}
              onChange={(e) => handleSettingChange('ballCount', parseInt(e.target.value))}
              className="w-full" />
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
                  className={`h-7 w-7 rounded-full border-2 transition-transform active:scale-90 ${
                    settings.ballColor.toLowerCase() === c.toLowerCase() ? 'border-white scale-110' : 'border-transparent'
                  }`}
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
      )}

      <div className="rounded-3xl bg-panel p-3 shadow-card">
        <div ref={containerRef} className="relative w-full">
          <canvas ref={canvasRef} className="block rounded-2xl" />
        </div>
      </div>

      <div className="flex gap-2">
        {phase === 'idle' && (
          <button onClick={start}
            className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-base font-bold text-white shadow-glow active:scale-[0.99]">
            ▶ Start
          </button>
        )}
        {phase === 'running' && (
          <button onClick={pause}
            className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-base font-bold text-white shadow-glow active:scale-[0.99]">
            ⏸ Pause
          </button>
        )}
        {phase === 'paused' && (
          <button onClick={resume}
            className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-base font-bold text-white shadow-glow active:scale-[0.99]">
            ▶ Resume
          </button>
        )}
        <button onClick={reset}
          className="flex-1 rounded-xl bg-navy py-3 text-base font-bold text-slate-300 active:scale-95">
          ↻ Reset
        </button>
      </div>
    </div>
  );
}
