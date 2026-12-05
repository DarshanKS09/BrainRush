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

type Settings = {
  ballSpeed: number;
  ringRotationSpeed: number;
  ringRotationDirection: 1 | -1;
  gapSize: number; // radians
  ballColor: string;
  soundEnabled: boolean;
  ballRadius: number; // radius of each ball in pixels
};

const DEFAULT_SETTINGS: Settings = {
  ballSpeed: 200,
  ringRotationSpeed: 1.0,
  ringRotationDirection: 1,
  gapSize: 0.4,
  ballColor: '#22d3ee',
  soundEnabled: true,
  ballRadius: 6,
};

const COLOR_PRESETS = ['#22d3ee', '#8b5cf6', '#e879f9', '#fbbf24', '#34d399', '#f87171', '#ffffff', '#f472b6'];
const MAX_BALLS = 50000;
const ESCAPE_EFFECT_MS = 600;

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

  // Shared audio context for game sounds (unlocked via user gesture).
  const audioContextRef = useRef<AudioContext | null>(null);

  // Ensure the audio context is created and resumed after a user gesture.
  const ensureSoundAudio = useCallback(async (): Promise<AudioContext | null> => {
    if (typeof window === 'undefined') return null;
    const AudioContextClass = window.AudioContext;
    if (!AudioContextClass) return null;
    try {
      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        audioContextRef.current = new AudioContextClass();
      }
      const audio = audioContextRef.current;
      if (audio.state !== 'running') await audio.resume();
      return audio.state === 'running' ? audio : null;
    } catch {
      return null;
    }
  }, []);

  // Throttle bounce sounds so many simultaneous wall hits don't overwhelm the audio engine.
  const lastBounceSoundRef = useRef(0);

  // Play a game sound (start / bounce / win). Respects settings.soundEnabled and throttling.
  const playGameSound = useCallback((kind: 'start' | 'bounce' | 'win') => {
    if (!settingsRef.current.soundEnabled) return;
    const audio = audioContextRef.current;
    if (!audio || audio.state !== 'running') return;

    const now = audio.currentTime;
    // Throttle bounce sounds to avoid audio buffer overflow from many simultaneous hits.
    if (kind === 'bounce') {
      if (now - lastBounceSoundRef.current < 0.035) return;
      lastBounceSoundRef.current = now;
    }

    const c = audioContextRef.current!;

    const makeMetalClack = (level: number) => {
      const length = Math.max(1, Math.floor(c.sampleRate * 0.028));
      const buffer = c.createBuffer(1, length, c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const envelope = Math.pow(1 - i / length, 5);
        data[i] = (Math.random() * 2 - 1) * envelope;
      }
      const source = c.createBufferSource();
      const filter = c.createBiquadFilter();
      const gain = c.createGain();
      source.buffer = buffer;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2600, now);
      filter.Q.setValueAtTime(0.9, now);
      gain.gain.setValueAtTime(level, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(c.destination);
      source.start(now);
      source.stop(now + 0.03);
    };

    const makeMetalPing = (frequency: number, gainValue: number, decay: number, offset = 0) => {
      const osc = c.createOscillator();
      const gainNode = c.createGain();
      const filter = c.createBiquadFilter();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, now + offset);
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(700, now + offset);
      gainNode.gain.setValueAtTime(0.0001, now + offset);
      gainNode.gain.exponentialRampToValueAtTime(gainValue, now + offset + 0.002);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + offset + decay);
      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(c.destination);
      osc.start(now + offset);
      osc.stop(now + offset + decay + 0.01);
    };

    if (kind === 'start') {
      makeMetalPing(980, 0.045, 0.10);
    } else if (kind === 'win') {
      makeMetalPing(523.25, 0.2, 0.3);
      makeMetalPing(659.25, 0.2, 0.3, 0.1);
      makeMetalPing(783.99, 0.2, 0.3, 0.2);
    } else {
      // 'bounce' - metallic wall collision sound, same as Scissor Split.
      makeMetalClack(0.12);
      makeMetalPing(2150, 0.075, 0.085, 0.002);
      makeMetalPing(3270, 0.035, 0.055, 0.006);
    }
  }, []);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(true);
  const [escapedCount, setEscapedCount] = useState(0);
  const [ballCountLive, setBallCountLive] = useState(1);
  const [phase, setPhase] = useState<Phase>('idle');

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
    const B = ringRadius - s.ballRadius;
    const gapSize = s.gapSize;
    const simSpeed = 1;

    const ringAngleStart = ringAngleRef.current;
    const rotationPerSecond = s.ringRotationSpeed * s.ringRotationDirection;
    ringAngleRef.current += rotationPerSecond * dt * simSpeed;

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
          if (Math.hypot(ball.x, ball.y) > ringRadius + s.ballRadius) {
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
        if (Math.hypot(ball.x, ball.y) > ringRadius + s.ballRadius) {
          ball.escaped = true;
          ball.escapeTime = now;
          escapedCountRef.current++;
          anyEscaped = true;
        }
        next.push(ball);
        continue;
      }

      // Compute incoming speed before modifying velocity
      const incomingSpeed = Math.hypot(ball.vx, ball.vy) || s.ballSpeed;
      // Inward normal (points toward center from collision point)
      const inwardX = -nx;
      const inwardY = -ny;
      // Tangential direction (perpendicular to normal)
      const tx = -ny;
      const ty = nx;

      // Randomized rebound: redirect ball away from wall with strong inward component
      // Generate a random angle that always has a strong inward radial component
      // This ensures balls move away from the wall, not along it or back into it
      const randomAngle = (Math.random() * 2 - 1) * (Math.PI / 4); // -45° to +45° from inward direction
      // Speed variation: 80-120% of incoming speed for natural feel
      const reboundSpeed = incomingSpeed * (0.8 + Math.random() * 0.4);
      // Random tangential component: sin(angle) gives variation left/right
      const tangentialFactor = Math.sin(randomAngle);
      // Radial component: cos(angle) is always positive and strong (>= 0.707 for 45°)
      const radialFactor = Math.cos(randomAngle);
      ball.vx = inwardX * reboundSpeed * radialFactor + tx * reboundSpeed * tangentialFactor;
      ball.vy = inwardY * reboundSpeed * radialFactor + ty * reboundSpeed * tangentialFactor;

      // Strong positional correction inward to prevent repeated collisions at same point
      // Move well inside the boundary so the ball is visibly detached from the wall
      const safeRadius = Math.max(0, B - 12);
      ball.x = nx * safeRadius;
      ball.y = ny * safeRadius;

      if (s.soundEnabled) playGameSound('bounce');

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
      ctx2.arc(cx + ball.x, cy + ball.y, s.ballRadius, 0, Math.PI * 2);
      ctx2.fill();
      // Thin outline keeps neighbouring balls visually distinct when crowded.
      ctx2.shadowBlur = 0;
      ctx2.lineWidth = 1;
      ctx2.strokeStyle = 'rgba(8, 12, 24, 0.95)';
      ctx2.stroke();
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
    unlockAudio();
    void ensureSoundAudio();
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
            <label className="text-xs text-slate-400">Ball size</label>
            <span className="text-xs font-bold text-white">{settings.ballRadius} px</span>
          </div>
          <input type="range" min="3" max="14" step="1" value={settings.ballRadius}
            onChange={(e) => handleSettingChange('ballRadius', parseInt(e.target.value))}
            className="w-full" />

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