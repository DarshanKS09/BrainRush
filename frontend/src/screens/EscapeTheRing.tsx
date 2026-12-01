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
  trail: { x: number; y: number }[];
};

type Settings = {
  ballCount: number;
  ballSpeed: number;
  ringRotationSpeed: number;
  ringRotationDirection: 1 | -1;
  gapSize: number; // in radians
  ballColors: string[];
  simulationSpeed: number;
};

const DEFAULT_SETTINGS: Settings = {
  ballCount: 5,
  ballSpeed: 200,
  ringRotationSpeed: 1.0,
  ringRotationDirection: 1,
  gapSize: 0.4,
  ballColors: ['#22d3ee', '#8b5cf6', '#e879f9', '#fbbf24', '#34d399'],
  simulationSpeed: 1.0,
};

const BALL_RADIUS = 6;
const TRAIL_LENGTH = 12;

export function EscapeTheRingScreen({
  ctx,
  sessionId,
  onExit,
}: {
  ctx: WebAppContext;
  sessionId: string;
  onExit: () => void;
}) {
  // Use ctx and sessionId to avoid unused variable warnings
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
  const [totalBalls, setTotalBalls] = useState(DEFAULT_SETTINGS.ballCount);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const initBalls = useCallback(() => {
    const s = settingsRef.current;
    const balls: Ball[] = [];
    const colors = s.ballColors.length > 0 ? s.ballColors : ['#22d3ee'];
    for (let i = 0; i < s.ballCount; i++) {
      const angle = (Math.PI * 2 * i) / s.ballCount;
      const r = 60; // start near center
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r;
      const speed = s.ballSpeed;
      const dirAngle = Math.random() * Math.PI * 2;
      balls.push({
        x,
        y,
        vx: Math.cos(dirAngle) * speed,
        vy: Math.sin(dirAngle) * speed,
        color: colors[i % colors.length],
        escaped: false,
        escapeTime: 0,
        trail: [],
      });
    }
    ballsRef.current = balls;
    ringAngleRef.current = 0;
    escapedCountRef.current = 0;
    setEscapedCount(0);
    setTotalBalls(s.ballCount);
  }, []);

  const start = useCallback(() => {
    initBalls();
    setPhase('running');
    haptic('light');
    playSound('start');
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
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const ringRadius = Math.min(cx, cy) * 0.65;
    const gapSize = s.gapSize;
    const simSpeed = s.simulationSpeed;

    ringAngleRef.current += s.ringRotationSpeed * s.ringRotationDirection * dt * simSpeed;

    let escaped = 0;
    for (const ball of balls) {
      if (ball.escaped) {
        // Continue moving freely outside
        ball.x += ball.vx * dt * simSpeed;
        ball.y += ball.vy * dt * simSpeed;
        // Add trail
        ball.trail.push({ x: ball.x, y: ball.y });
        if (ball.trail.length > TRAIL_LENGTH) ball.trail.shift();
        continue;
      }

      // Update position
      ball.x += ball.vx * dt * simSpeed;
      ball.y += ball.vy * dt * simSpeed;

      // Add trail
      ball.trail.push({ x: ball.x, y: ball.y });
      if (ball.trail.length > TRAIL_LENGTH) ball.trail.shift();

      // Check distance from center
      const dist = Math.hypot(ball.x, ball.y);

      // Check collision with ring
      if (dist + BALL_RADIUS > ringRadius - 2 && dist - BALL_RADIUS < ringRadius + 2) {
        // Compute angle of ball relative to center
        const ballAngle = Math.atan2(ball.y, ball.x);
        // Gap center angle
        const gapCenter = ringAngleRef.current;
        // Normalize gap center
        let gapAngle = gapCenter % (Math.PI * 2);
        if (gapAngle < 0) gapAngle += Math.PI * 2;
        let ballAng = ballAngle % (Math.PI * 2);
        if (ballAng < 0) ballAng += Math.PI * 2;

        // Check if ball is in gap
        let diff = Math.abs(ballAng - gapAngle);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff < gapSize / 2) {
          // Escape!
          ball.escaped = true;
          ball.escapeTime = performance.now();
          escaped++;
          haptic('success');
          playSound('win');
        } else {
          // Bounce off ring
          // Normal vector at collision point
          const nx = ball.x / dist;
          const ny = ball.y / dist;
          // Reflect velocity
          const dot = ball.vx * nx + ball.vy * ny;
          ball.vx -= 2 * dot * nx;
          ball.vy -= 2 * dot * ny;
          // Push ball out of ring
          const overlap = ringRadius - dist;
          ball.x += nx * overlap;
          ball.y += ny * overlap;
          // Add slight damping
          ball.vx *= 0.95;
          ball.vy *= 0.95;
        }
      }

      // Also check if ball is inside and hits inner boundary
      if (dist + BALL_RADIUS > ringRadius + 2) {
        // Push back inside
        const nx = ball.x / dist;
        const ny = ball.y / dist;
        ball.x = nx * (ringRadius - BALL_RADIUS - 1);
        ball.y = ny * (ringRadius - BALL_RADIUS - 1);
        // Reflect
        const dot = ball.vx * nx + ball.vy * ny;
        ball.vx -= 2 * dot * nx;
        ball.vy -= 2 * dot * ny;
        ball.vx *= 0.95;
        ball.vy *= 0.95;
      }
    }

    escapedCountRef.current += escaped;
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
    ctx2.scale(dpr, dpr);

    const cx = w / 2;
    const cy = h / 2;
    const ringRadius = Math.min(cx, cy) * 0.65;
    const s = settingsRef.current;

    // Dark background
    ctx2.fillStyle = '#0a0e1a';
    ctx2.fillRect(0, 0, w, h);

    // Subtle radial gradient
    const grad = ctx2.createRadialGradient(cx, cy, 0, cx, cy, ringRadius * 1.5);
    grad.addColorStop(0, 'rgba(139, 92, 246, 0.08)');
    grad.addColorStop(1, 'rgba(10, 14, 26, 0)');
    ctx2.fillStyle = grad;
    ctx2.fillRect(0, 0, w, h);

    // Draw ring with gap
    const gapSize = s.gapSize;
    const gapCenter = ringAngleRef.current;
    const startAngle = gapCenter + gapSize / 2;
    const endAngle = gapCenter + Math.PI * 2 - gapSize / 2;

    // Glowing ring
    ctx2.shadowBlur = 15;
    ctx2.shadowColor = '#8b5cf6';
    ctx2.strokeStyle = '#8b5cf6';
    ctx2.lineWidth = 3;
    ctx2.beginPath();
    ctx2.arc(cx, cy, ringRadius, startAngle, endAngle);
    ctx2.stroke();

    // Gap indicator (brighter)
    ctx2.shadowBlur = 20;
    ctx2.shadowColor = '#22d3ee';
    ctx2.strokeStyle = '#22d3ee';
    ctx2.lineWidth = 4;
    ctx2.beginPath();
    ctx2.arc(cx, cy, ringRadius, gapCenter - gapSize / 2, gapCenter + gapSize / 2);
    ctx2.stroke();

    // Reset shadow
    ctx2.shadowBlur = 0;

    // Draw balls
    for (const ball of ballsRef.current) {
      // Trail
      if (ball.trail.length > 1) {
        ctx2.strokeStyle = ball.color;
        ctx2.lineWidth = 2;
        ctx2.globalAlpha = 0.3;
        ctx2.beginPath();
        ctx2.moveTo(cx + ball.trail[0].x, cy + ball.trail[0].y);
        for (let i = 1; i < ball.trail.length; i++) {
          ctx2.lineTo(cx + ball.trail[i].x, cy + ball.trail[i].y);
        }
        ctx2.stroke();
        ctx2.globalAlpha = 1;
      }

      // Ball
      ctx2.shadowBlur = 10;
      ctx2.shadowColor = ball.color;
      ctx2.fillStyle = ball.color;
      ctx2.beginPath();
      ctx2.arc(cx + ball.x, cy + ball.y, BALL_RADIUS, 0, Math.PI * 2);
      ctx2.fill();
      ctx2.shadowBlur = 0;

      // Escape effect
      if (ball.escaped && performance.now() - ball.escapeTime < 500) {
        const t = (performance.now() - ball.escapeTime) / 500;
        ctx2.strokeStyle = ball.color;
        ctx2.lineWidth = 2;
        ctx2.globalAlpha = 1 - t;
        ctx2.beginPath();
        ctx2.arc(cx + ball.x, cy + ball.y, BALL_RADIUS + t * 20, 0, Math.PI * 2);
        ctx2.stroke();
        ctx2.globalAlpha = 1;
      }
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

  const handleBallCountChange = (count: number) => {
    handleSettingChange('ballCount', count);
  };

  const handleBallSpeedChange = (speed: number) => {
    handleSettingChange('ballSpeed', speed);
  };

  const handleRingRotationSpeedChange = (speed: number) => {
    handleSettingChange('ringRotationSpeed', speed);
  };

  const handleRingRotationDirectionToggle = () => {
    handleSettingChange('ringRotationDirection', settings.ringRotationDirection === 1 ? -1 : 1);
  };

  const handleGapSizeChange = (size: number) => {
    handleSettingChange('gapSize', size);
  };

  const handleSimulationSpeedChange = (speed: number) => {
    handleSettingChange('simulationSpeed', speed);
  };

  const handleBallColorChange = (index: number, color: string) => {
    setSettings((prev) => {
      const colors = [...prev.ballColors];
      colors[index] = color;
      return { ...prev, ballColors: colors };
    });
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
            <span className="text-xs text-slate-400">Balls escaped</span>
            <span className="text-sm font-bold text-neon-cyan">{escapedCount} / {totalBalls}</span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ball count</label>
              <span className="text-xs font-bold text-white">{settings.ballCount}</span>
            </div>
            <input
              type="range"
              min="1"
              max="20"
              value={settings.ballCount}
              onChange={(e) => handleBallCountChange(parseInt(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ball speed</label>
              <span className="text-xs font-bold text-white">{settings.ballSpeed}</span>
            </div>
            <input
              type="range"
              min="50"
              max="500"
              step="10"
              value={settings.ballSpeed}
              onChange={(e) => handleBallSpeedChange(parseInt(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Ring rotation speed</label>
              <span className="text-xs font-bold text-white">{settings.ringRotationSpeed.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min="0"
              max="3"
              step="0.1"
              value={settings.ringRotationSpeed}
              onChange={(e) => handleRingRotationSpeedChange(parseFloat(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="flex items-center justify-between">
            <label className="text-xs text-slate-400">Ring direction</label>
            <button
              onClick={handleRingRotationDirectionToggle}
              className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95"
            >
              {settings.ringRotationDirection === 1 ? '↻ Clockwise' : '↺ Counter'}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Gap size</label>
              <span className="text-xs font-bold text-white">{(settings.gapSize * 57.3).toFixed(0)}°</span>
            </div>
            <input
              type="range"
              min="0.1"
              max="1.2"
              step="0.05"
              value={settings.gapSize}
              onChange={(e) => handleGapSizeChange(parseFloat(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Simulation speed</label>
              <span className="text-xs font-bold text-white">{settings.simulationSpeed.toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min="0.25"
              max="2"
              step="0.25"
              value={settings.simulationSpeed}
              onChange={(e) => handleSimulationSpeedChange(parseFloat(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs text-slate-400">Ball colours</label>
            <div className="flex gap-2 flex-wrap">
              {settings.ballColors.map((color, i) => (
                <input
                  key={i}
                  type="color"
                  value={color}
                  onChange={(e) => handleBallColorChange(i, e.target.value)}
                  className="w-8 h-8 rounded-lg cursor-pointer border-2 border-white/20"
                />
              ))}
              {settings.ballColors.length < 10 && (
                <button
                  onClick={() => setSettings((prev) => ({ ...prev, ballColors: [...prev.ballColors, '#ffffff'] }))}
                  className="w-8 h-8 rounded-lg bg-navy text-white text-xs font-bold"
                >
                  +
                </button>
              )}
              {settings.ballColors.length > 1 && (
                <button
                  onClick={() => setSettings((prev) => ({ ...prev, ballColors: prev.ballColors.slice(0, -1) }))}
                  className="w-8 h-8 rounded-lg bg-navy text-white text-xs font-bold"
                >
                  −
                </button>
              )}
            </div>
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
          <button
            onClick={start}
            className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-base font-bold text-white shadow-glow active:scale-[0.99]"
          >
            ▶ Start
          </button>
        )}
        {phase === 'running' && (
          <button
            onClick={pause}
            className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-base font-bold text-white shadow-glow active:scale-[0.99]"
          >
            ⏸ Pause
          </button>
        )}
        {phase === 'paused' && (
          <button
            onClick={resume}
            className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-base font-bold text-white shadow-glow active:scale-[0.99]"
          >
            ▶ Resume
          </button>
        )}
        <button
          onClick={reset}
          className="flex-1 rounded-xl bg-navy py-3 text-base font-bold text-slate-300 active:scale-95"
        >
          ↻ Reset
        </button>
      </div>
    </div>
  );
}
