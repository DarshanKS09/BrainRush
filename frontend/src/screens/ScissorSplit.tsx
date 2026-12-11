import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { useAudioScope, unlockAudio, setMuted, playSound } from '../audio';

type Phase = 'idle' | 'running' | 'finished';

type Ball = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  cutCooldown: number;
  trapTime: number;
  pendingCutContact?: { pair: number; bladeIndex: 0 | 1; age: number; x: number; y: number; angle: number };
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
  timerEnabled: boolean;
  timerDurationSeconds: number;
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
  timerEnabled: false,
  timerDurationSeconds: 10,
};

// Color presets for balls
const COLOR_PRESETS = ['#22d3ee', '#8b5cf6', '#e879f9', '#fbbf24', '#34d399', '#f87171', '#ffffff', '#f472b6'];
const MAX_BALLS = 5000;
const CUT_COOLDOWN_SECONDS = 0.08;
const PENDING_CUT_WINDOW_SECONDS = 0.16;

// ---------- Utility functions ----------

function makeIdleBall(color: string): Ball {
  return { x: 0, y: 0, vx: 0, vy: 0, color, cutCooldown: 0, trapTime: 0 };
}

// ---------- Counter-rotating scissor geometry ----------

type BladeSegment = { ax: number; ay: number; bx: number; by: number; angle: number; omega: number };

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return { distance: Math.hypot(px - qx, py - qy), x: qx, y: qy };
}

function getBladeSegments(angle: number, count: number, length: number, angularSpeed = 1): BladeSegment[] {
  const segments: BladeSegment[] = [];
  const safeCount = Math.max(1, Math.min(12, Math.floor(count)));
  // Each scissor is a pair of separate pivoted blades (rays), not two
  // diameter lines. The first blade rotates clockwise and the second counter-clockwise.
  for (let i = 0; i < safeCount; i++) {
    const phase = (Math.PI * i) / safeCount;
    const a1 = phase + angle;
    const a2 = phase - angle;
    for (const [a, omega] of [[a1, angularSpeed], [a2, -angularSpeed]] as const) {
      const dx = Math.cos(a) * length;
      const dy = Math.sin(a) * length;
      segments.push({ ax: 0, ay: 0, bx: dx, by: dy, angle: a, omega });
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
  const audioContextRef = useRef<AudioContext | null>(null);
  const timerEndAtRef = useRef(0);
  const timerRemainingRef = useRef(0);

  // Create one persistent audio context. Resume it after user interaction and
  // recover automatically if the browser suspends it after tab inactivity.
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

  const lastBounceSoundRef = useRef(0);
  const playGameSound = useCallback((kind: 'start' | 'bounce' | 'split') => {
    if (!settingsRef.current.soundEnabled) return;
    const audio = audioContextRef.current;
    if (!audio || audio.state !== 'running') {
      // Do not create/resume audio from the animation loop; the context is
      // unlocked by the start/pointer gesture and retried on the next gesture.
      return;
    }

    const now = audio.currentTime;
    // Many balls can hit in the same frame. Throttle only impact sounds so
    // the browser does not accumulate thousands of simultaneous nodes.
    if (kind === 'bounce') {
      if (now - lastBounceSoundRef.current < 0.035) return;
      lastBounceSoundRef.current = now;
    }

    const makeMetalPing = (frequency: number, gainValue: number, decay: number, offset = 0) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      const filter = audio.createBiquadFilter();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, now + offset);
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(700, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(gainValue, now + offset + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + decay);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(audio.destination);
      osc.start(now + offset);
      osc.stop(now + offset + decay + 0.01);
    };

    const makeMetalClack = (level: number) => {
      // A very short filtered noise transient gives the impact a hard metal
      // attack; inharmonic partials provide a bright metallic ring, not a buzz.
      const length = Math.max(1, Math.floor(audio.sampleRate * 0.028));
      const buffer = audio.createBuffer(1, length, audio.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const envelope = Math.pow(1 - i / length, 5);
        data[i] = (Math.random() * 2 - 1) * envelope;
      }
      const source = audio.createBufferSource();
      const filter = audio.createBiquadFilter();
      const gain = audio.createGain();
      source.buffer = buffer;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2600, now);
      filter.Q.setValueAtTime(0.9, now);
      gain.gain.setValueAtTime(level, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(audio.destination);
      source.start(now);
      source.stop(now + 0.03);
    };

    if (kind === 'split') {
      makeMetalClack(0.16);
      makeMetalPing(1850, 0.10, 0.11);
      makeMetalPing(2780, 0.055, 0.075, 0.018);
    } else if (kind === 'start') {
      makeMetalPing(980, 0.045, 0.10);
    } else {
      makeMetalClack(0.12);
      makeMetalPing(2150, 0.075, 0.085, 0.002);
      makeMetalPing(3270, 0.035, 0.055, 0.006);
    }
  }, []);

  const playTimerAlarm = useCallback(() => {
    const audioContext = audioContextRef.current;

    if (!audioContext || audioContext.state !== 'running') {
      playSound('win');
      return;
    }

    const startAt = audioContext.currentTime;

    // Three short alarm beeps (identical to Escape Ring).
    for (let i = 0; i < 3; i++) {
      const beepStart = startAt + i * 0.45;

      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();

      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(880, beepStart);

      gain.gain.setValueAtTime(0.0001, beepStart);
      gain.gain.exponentialRampToValueAtTime(0.16, beepStart + 0.015);
      gain.gain.setValueAtTime(0.16, beepStart + 0.25);
      gain.gain.exponentialRampToValueAtTime(0.0001, beepStart + 0.32);

      oscillator.connect(gain);
      gain.connect(audioContext.destination);

      oscillator.start(beepStart);
      oscillator.stop(beepStart + 0.34);
    }
  }, []);

  const [phase, setPhase] = useState<Phase>('idle');
  const [settings, setSettings] = useState<ScissorSplitSettings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(true);
  const [ballCountLive, setBallCountLive] = useState(1);
  const [generatedBallResult, setGeneratedBallResult] = useState<number | null>(null);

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
    timerEndAtRef.current = 0;
    timerRemainingRef.current = 0;
    setGeneratedBallResult(null);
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
        trapTime: 0,
      },
    ];
    ringAngleRef.current = 0;
    scissorAngleRef.current = 0;
    setBallCountLive(1);
    setGeneratedBallResult(null);
    setPhase('running');
    haptic('light');
    // Initialize timer if enabled.
    if (s.timerEnabled) {
      timerEndAtRef.current = performance.now() + s.timerDurationSeconds * 1000;
      timerRemainingRef.current = s.timerDurationSeconds;
    } else {
      timerEndAtRef.current = 0;
      timerRemainingRef.current = 0;
    }
    void ensureSoundAudio().then(() => playGameSound('start'));
  }, [ensureSoundAudio, playGameSound]);

  const reset = useCallback(() => {
    stopToIdle();
  }, [stopToIdle]);

  const update = useCallback((dt: number) => {
    const s = settingsRef.current;
    // Timer countdown.
    if (timerEndAtRef.current > 0) {
      const remaining = Math.max(0, Math.ceil((timerEndAtRef.current - performance.now()) / 1000));
      timerRemainingRef.current = remaining;
      if (remaining <= 0) {
        // Set to zero first so the alarm can only trigger once.
        timerEndAtRef.current = 0;
        phaseRef.current = 'finished';
        setPhase('finished');
        setGeneratedBallResult(ballsRef.current.length);
        haptic('success');
        if (s.soundEnabled) {
          playTimerAlarm();
        }
        return;
      }
    }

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
      const travel = Math.hypot(dx, dy);
      const bladeTravel = bladeLength * Math.abs(scissorOmega) * simDt;
      // Dense swept sampling prevents fast balls / rotating blades from tunnelling
      // through the narrow contact zone between animation frames.
      const samples = Math.max(8, Math.min(160, Math.ceil(Math.max(travel, bladeTravel) / Math.max(0.75, ballRadius * 0.12))));
      const contactLimit = ballRadius + bladeHalfWidth;

      let bladeCollision: { x: number; y: number; t: number; blade: BladeSegment; hitX: number; hitY: number; distance: number } | null = null;
      let cutAt: { x: number; y: number; bladeA: BladeSegment; bladeB: BladeSegment; t: number } | null = null;
      let trapAt: { x: number; y: number; t: number } | null = null;
      let trappedThisFrame = false;

      // Sweep the ball against the moving blade capsules. A split is triggered
      // when the ball's swept path contacts BOTH blades of the SAME pair during
      // this frame. The contacts do not need to occur at the exact same sample:
      // that was causing most visible near-misses in gameplay.
      if (ball.pendingCutContact) {
        ball.pendingCutContact.age -= simDt;
        if (ball.pendingCutContact.age <= 0) ball.pendingCutContact = undefined;
      }
      const pairContacts = new Map<number, {
        a?: { x: number; y: number; blade: BladeSegment; t: number };
        b?: { x: number; y: number; blade: BladeSegment; t: number };
      }>();

      for (let sample = 1; sample <= samples && !cutAt; sample++) {
        const t = sample / samples;
        const px = prevX + dx * t;
        const py = prevY + dy * t;
        const frameAngle = scissorStart + scissorOmega * simDt * t;
        const blades = getBladeSegments(frameAngle, s.bladeCount, bladeLength, scissorOmega);

        for (let pair = 0; pair < blades.length; pair += 2) {
          const bladeA = blades[pair];
          const bladeB = blades[pair + 1];
          if (!bladeA || !bladeB) continue;

          const hitA = distanceToSegment(px, py, bladeA.ax, bladeA.ay, bladeA.bx, bladeA.by);
          const hitB = distanceToSegment(px, py, bladeB.ax, bladeB.ay, bladeB.bx, bladeB.by);
          const touchesA = hitA.distance <= contactLimit;
          const touchesB = hitB.distance <= contactLimit;

          // Either blade is a solid obstacle, even when the other blade is
          // nowhere near the ball. Preserve the first contact for rebound.
          const candidates = [
            touchesA ? { blade: bladeA, hit: hitA } : null,
            touchesB ? { blade: bladeB, hit: hitB } : null,
          ].filter((v): v is { blade: BladeSegment; hit: ReturnType<typeof distanceToSegment> } => v !== null);
          if (candidates.length && !bladeCollision) {
            const chosen = candidates.sort((a, b) => a.hit.distance - b.hit.distance)[0];
            bladeCollision = {
              x: px, y: py, t, blade: chosen.blade,
              hitX: chosen.hit.x, hitY: chosen.hit.y, distance: chosen.hit.distance,
            };
          }

          if (ball.cutCooldown <= 0 && (touchesA || touchesB)) {
            const contacts = pairContacts.get(pair) ?? {};
            if (touchesA && !contacts.a) contacts.a = { x: px, y: py, blade: bladeA, t };
            if (touchesB && !contacts.b) contacts.b = { x: px, y: py, blade: bladeB, t };
            pairContacts.set(pair, contacts);

            // A contact can begin in one animation frame and reach the other
            // blade in the next. Retain that first contact briefly instead of
            // forgetting it at the end of every frame.
            const pending = ball.pendingCutContact;
            const touchesOppositePendingBlade = pending && pending.pair === pair &&
              ((pending.bladeIndex === 0 && touchesB) || (pending.bladeIndex === 1 && touchesA));
            if (contacts.a && contacts.b) {
              const cutX = (contacts.a.x + contacts.b.x) / 2;
              const cutY = (contacts.a.y + contacts.b.y) / 2;
              cutAt = { x: cutX, y: cutY, bladeA: contacts.a.blade, bladeB: contacts.b.blade, t: Math.max(contacts.a.t, contacts.b.t) };
            } else if (touchesOppositePendingBlade && pending) {
              const firstBlade = pending.bladeIndex === 0 ? bladeA : bladeB;
              const secondBlade = pending.bladeIndex === 0 ? bladeB : bladeA;
              cutAt = { x: (pending.x + px) / 2, y: (pending.y + py) / 2, bladeA: firstBlade, bladeB: secondBlade, t };
            }
            if (cutAt) {
              ball.pendingCutContact = undefined;
              trappedThisFrame = true;
              trapAt = { x: cutAt.x, y: cutAt.y, t };
              break;
            }
            if (!ball.pendingCutContact) {
              if (touchesA) ball.pendingCutContact = { pair, bladeIndex: 0, age: PENDING_CUT_WINDOW_SECONDS, x: px, y: py, angle: bladeA.angle };
              else if (touchesB) ball.pendingCutContact = { pair, bladeIndex: 1, age: PENDING_CUT_WINDOW_SECONDS, x: px, y: py, angle: bladeB.angle };
            }
          }
        }
      }

      if (!trappedThisFrame) ball.trapTime = 0;

      if (cutAt && next.length < MAX_BALLS - 1) {
        const baseAngle = (cutAt.bladeA.angle + cutAt.bladeB.angle) / 2 + Math.PI / 2;
        // Both fragments inherit the configured normal ball speed.
        const speed = s.ballSpeed;
        const spawnOffset = ballRadius + bladeHalfWidth + 2;
        const safeCenterRadius = Math.max(0, boundary - ballRadius - 2);
        // Exactly one ball becomes exactly two: net population increase is +1.
        for (const side of [-1, 1]) {
          const a = baseAngle + side * (0.18 + Math.random() * 0.12);
          let sx = cutAt.x + Math.cos(a) * spawnOffset;
          let sy = cutAt.y + Math.sin(a) * spawnOffset;
          // Keep both fragments safely inside the ring, even when the cut
          // happens close to the boundary.
          const spawnDist = Math.hypot(sx, sy);
          if (spawnDist > safeCenterRadius && spawnDist > 0) {
            sx = sx / spawnDist * safeCenterRadius;
            sy = sy / spawnDist * safeCenterRadius;
          }
          next.push({
            x: sx,
            y: sy,
            vx: Math.cos(a) * speed,
            vy: Math.sin(a) * speed,
            color: ball.color,
            cutCooldown: CUT_COOLDOWN_SECONDS,
            trapTime: 0,
          });
        }
        playGameSound('split');
        haptic('light');
        continue;
      }

      if (trapAt && trappedThisFrame) {
        // Hold the ball at the pinch point for a few frames; it will split
        // once sustained contact reaches the trap threshold above.
        ball.x = trapAt.x;
        ball.y = trapAt.y;
        ball.vx = 0;
        ball.vy = 0;
        next.push(ball);
        continue;
      }

      if (bladeCollision) {
        const { x: px, y: py, t, blade, hitX, hitY } = bladeCollision;
        let nx = px - hitX;
        let ny = py - hitY;
        let normalLength = Math.hypot(nx, ny);
        if (normalLength < 1e-6) {
          // If the ball centre lies exactly on the blade centreline, choose
          // the side normal that opposes its motion relative to the blade.
          nx = -Math.sin(blade.angle);
          ny = Math.cos(blade.angle);
          const pivotVx = -blade.omega * hitY;
          const pivotVy = blade.omega * hitX;
          const relativeDot = (ball.vx - pivotVx) * nx + (ball.vy - pivotVy) * ny;
          if (relativeDot > 0) { nx = -nx; ny = -ny; }
          normalLength = 1;
        }
        nx /= normalLength;
        ny /= normalLength;

        // Treat the blade as a hard, non-sticky obstacle. Reflect only the
        // ball's incoming normal velocity in world space; never inherit blade
        // tangential motion, which made the blade appear to carry the ball.
        const incomingNormal = ball.vx * nx + ball.vy * ny;
        if (incomingNormal < 0) {
          ball.vx -= 2 * incomingNormal * nx;
          ball.vy -= 2 * incomingNormal * ny;
        }
        // Guarantee a visible outward rebound even for a near-tangential hit.
        const outwardNormal = ball.vx * nx + ball.vy * ny;
        if (outwardNormal < s.ballSpeed * 0.22) {
          const correction = s.ballSpeed * 0.22 - outwardNormal;
          ball.vx += nx * correction;
          ball.vy += ny * correction;
        }
        const reboundSpeed = Math.hypot(ball.vx, ball.vy);
        if (reboundSpeed > 1e-8) {
          ball.vx = (ball.vx / reboundSpeed) * s.ballSpeed;
          ball.vy = (ball.vy / reboundSpeed) * s.ballSpeed;
        } else {
          ball.vx = nx * s.ballSpeed;
          ball.vy = ny * s.ballSpeed;
        }

        // Separate the ball from the blade surface so it cannot remain embedded.
        ball.x = hitX + nx * (contactLimit + 3.5);
        ball.y = hitY + ny * (contactLimit + 3.5);
        const bladeSafeRadius = Math.max(0, boundary - 1.5);
        const bladePosDist = Math.hypot(ball.x, ball.y);
        if (bladePosDist > bladeSafeRadius && bladePosDist > 0) {
          ball.x = ball.x / bladePosDist * bladeSafeRadius;
          ball.y = ball.y / bladePosDist * bladeSafeRadius;
        }
        const remaining = simDt * (1 - t);
        ball.x += ball.vx * remaining;
        ball.y += ball.vy * remaining;
        // If the remaining movement reaches the ring, perform a real inward
        // bounce instead of merely clamping the position. Position-only clamping
        // leaves outward velocity intact and makes balls pile up at the edge.
        const afterTravelDist = Math.hypot(ball.x, ball.y);
        if (afterTravelDist > boundary - 1.5 && afterTravelDist > 0) {
          const wallNx = ball.x / afterTravelDist;
          const wallNy = ball.y / afterTravelDist;
          const outwardSpeed = ball.vx * wallNx + ball.vy * wallNy;
          if (outwardSpeed > 0) {
            ball.vx -= 2 * outwardSpeed * wallNx;
            ball.vy -= 2 * outwardSpeed * wallNy;
          }
          ball.x = wallNx * (boundary - 1.5);
          ball.y = wallNy * (boundary - 1.5);
          // Keep the same configured speed after the wall response.
          const wallBounceSpeed = Math.hypot(ball.vx, ball.vy);
          if (wallBounceSpeed > 1e-8) {
            ball.vx = ball.vx / wallBounceSpeed * s.ballSpeed;
            ball.vy = ball.vy / wallBounceSpeed * s.ballSpeed;
          }
        }
        next.push(ball);
        playGameSound('bounce');
        continue;
      }

      // No scissor contact: advance normally, then check the outer ring.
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
      // Outer-ring collision is always bounce-only. It never splits a ball.
      const radialVelocity = ball.vx * nx + ball.vy * ny;
      if (radialVelocity > 0) {
        ball.vx -= 2 * radialVelocity * nx;
        ball.vy -= 2 * radialVelocity * ny;
      }
      ball.x = nx * (boundary - 1.5);
      ball.y = ny * (boundary - 1.5);
      playGameSound('bounce');
      next.push(ball);
    }

    ballsRef.current = next;
    setBallCountLive(next.length);
  }, [playGameSound, playTimerAlarm]);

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
    const blades = getBladeSegments(scissorAngleRef.current, s.bladeCount, bladeLength, s.bladeSpeed);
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
      c.beginPath();
      c.arc(cx + ball.x, cy + ball.y, ballRadius, 0, Math.PI * 2);
      c.fill();
      // Thin outline keeps neighbouring balls visually distinct when crowded.
      // Rendering-only change: does not affect ball size, physics, or splitting.
      c.shadowBlur = 0;
      c.lineWidth = 1;
      c.strokeStyle = 'rgba(8, 12, 24, 0.95)';
      c.stroke();
    }

    const activeBallCount = ballsRef.current.length;
    c.fillStyle = '#e2e8f0';
    c.font = 'bold 14px system-ui, -apple-system, sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(`${activeBallCount}`, cx, Math.min(cy + ringRadius + 18, h - 10));

    // Digital countdown timer.
    if (phaseRef.current === 'running' && s.timerEnabled) {
      const seconds = timerRemainingRef.current;
      const minutes = Math.floor(seconds / 60);
      const remainingSeconds = seconds % 60;
      const digitalTime = `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;

      c.fillStyle =
        seconds <= 5 ? '#fb7185' : '#22d3ee';
      c.font = 'bold 24px monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.shadowColor =
        seconds <= 5 ? '#fb7185' : '#22d3ee';
      c.shadowBlur = 14;
      c.fillText(
        digitalTime,
        cx,
        Math.min(cy + ringRadius + 52, h - 12),
      );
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
      if (phaseRef.current === 'idle' || phaseRef.current === 'finished') {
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

          {settings.timerEnabled ? (
            <div className="space-y-2 rounded-xl bg-navy/70 px-3 py-2">
              <div className="flex items-center justify-between">
                <label className="text-xs text-slate-400">Round duration</label>
                <span className="text-xs font-bold text-white">
                  {settings.timerDurationSeconds} seconds
                </span>
              </div>
              <input
                type="range"
                min="1"
                max="30"
                step="1"
                value={settings.timerDurationSeconds}
                onChange={(e) =>
                  handleSettingChange('timerDurationSeconds', parseInt(e.target.value, 10))
                }
                className="w-full"
                aria-label="Timer duration in seconds"
              />
              <div className="flex justify-between text-[10px] text-slate-500">
                <span>1 sec</span>
                <span>30 sec</span>
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Timer mode</label>
            </div>
            <button
              type="button"
              onClick={() =>
                handleSettingChange('timerEnabled', !settings.timerEnabled)
              }
              aria-pressed={settings.timerEnabled}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold active:scale-95 ${settings.timerEnabled ? 'bg-neon-cyan text-navy' : 'bg-slate-700 text-slate-200'}`}>
              {settings.timerEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">Balls</label>
            </div>
            <span className="text-sm font-bold text-neon-cyan">
              {ballCountLive}
            </span>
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
          {phase === 'finished' && generatedBallResult !== null ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-slate-950/55">
              <div className="rounded-3xl border border-cyan-300/70 bg-slate-900/95 px-7 py-6 text-center shadow-2xl">
                <div className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">
                  Time's up!
                </div>
                <div className="mt-2 text-6xl font-black tabular-nums text-cyan-300 drop-shadow-[0_0_18px_rgba(34,211,238,0.9)]">
                  {generatedBallResult.toLocaleString()}
                </div>
                <div className="mt-1 text-sm font-bold uppercase tracking-wider text-white">
                  Balls
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}