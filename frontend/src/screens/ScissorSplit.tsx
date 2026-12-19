import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { useAudioScope, unlockAudio, setMuted, playSound } from '../audio';
import {
  distanceToSegment,
  evaluateBladeCut,
  getBladeSegments,
  type BladeSegment,
} from '../scissorsplitutil';

type Phase = 'idle' | 'running' | 'finished';

type Ball = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  cutCooldown: number;
  trapTime: number;
};

type ScissorSplitSettings = {
  ballSpeed: number;
  ringRotationSpeed: number;
  ringRotationDirection: 1 | -1;
  ballColor: string;
  soundEnabled: boolean;
  bladeCount: number;
  bladeLength: number;
  bladeThickness: number;
  bladeSpeed: number;
  ballRadius: number;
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

const COLOR_PRESETS = [
  '#22d3ee',
  '#8b5cf6',
  '#e879f9',
  '#fbbf24',
  '#34d399',
  '#f87171',
  '#ffffff',
  '#f472b6',
];

const MAX_BALLS = 5000;
const CUT_COOLDOWN_SECONDS = 0.08;

// Both blades must contact the ball within this time window.
// This avoids missing a real cut because contacts happened between samples.
const CUT_CONTACT_WINDOW_SECONDS = 0.055;

function makeIdleBall(color: string): Ball {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    color,
    cutCooldown: 0,
    trapTime: 0,
  };
}

function drawMetalBlade(
  ctx: CanvasRenderingContext2D,
  blade: BladeSegment,
  thickness: number,
) {
  const { ax, ay, bx, by } = blade;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = 'rgba(35, 42, 60, 0.95)';
  ctx.lineWidth = thickness + 4;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();

  const metal = ctx.createLinearGradient(ax, ay, bx, by);
  metal.addColorStop(0, '#68738c');
  metal.addColorStop(0.22, '#e7edf8');
  metal.addColorStop(0.5, '#9ba8c0');
  metal.addColorStop(0.78, '#edf2fb');
  metal.addColorStop(1, '#68738c');

  ctx.strokeStyle = metal;
  ctx.lineWidth = thickness;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.lineWidth = Math.max(1, thickness * 0.12);
  ctx.beginPath();
  ctx.moveTo(ax * 0.92, ay * 0.92);
  ctx.lineTo(bx * 0.92, by * 0.92);
  ctx.stroke();

  ctx.restore();
}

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

  const ballsRef = useRef<Ball[]>([
    makeIdleBall(DEFAULT_SETTINGS.ballColor),
  ]);

  const ringAngleRef = useRef(0);
  const scissorAngleRef = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  const settingsRef = useRef<ScissorSplitSettings>(DEFAULT_SETTINGS);
  const lastTimeRef = useRef(0);

  const audioContextRef = useRef<AudioContext | null>(null);
  const timerEndAtRef = useRef(0);
  const timerRemainingRef = useRef(0);

  type SplitParticle = {
    x: number;
    y: number;
    vx: number;
    vy: number;
  };

  type SplitEffect = {
    x: number;
    y: number;
    angle: number;
    color: string;
    start: number;
    particles: SplitParticle[];
  };

  const splitEffectsRef = useRef<SplitEffect[]>([]);

  const ensureSoundAudio = useCallback(
    async (): Promise<AudioContext | null> => {
      if (typeof window === 'undefined') return null;

      const AudioContextClass = window.AudioContext;
      if (!AudioContextClass) return null;

      try {
        if (
          !audioContextRef.current ||
          audioContextRef.current.state === 'closed'
        ) {
          audioContextRef.current = new AudioContextClass();
        }

        const audio = audioContextRef.current;

        if (audio.state !== 'running') {
          await audio.resume();
        }

        return audio.state === 'running' ? audio : null;
      } catch {
        return null;
      }
    },
    [],
  );

  const lastBounceSoundRef = useRef(0);

  const playGameSound = useCallback(
    (kind: 'start' | 'bounce' | 'split') => {
      if (!settingsRef.current.soundEnabled) return;

      const audio = audioContextRef.current;

      if (!audio || audio.state !== 'running') return;

      const now = audio.currentTime;

      if (kind === 'bounce') {
        if (now - lastBounceSoundRef.current < 0.035) return;
        lastBounceSoundRef.current = now;
      }

      const makeMetalPing = (
        frequency: number,
        gainValue: number,
        decay: number,
        offset = 0,
      ) => {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        const filter = audio.createBiquadFilter();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(frequency, now + offset);

        filter.type = 'highpass';
        filter.frequency.setValueAtTime(700, now + offset);

        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(
          gainValue,
          now + offset + 0.002,
        );
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + offset + decay,
        );

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(audio.destination);

        osc.start(now + offset);
        osc.stop(now + offset + decay + 0.01);
      };

      const makeMetalClack = (level: number) => {
        const length = Math.max(
          1,
          Math.floor(audio.sampleRate * 0.028),
        );

        const buffer = audio.createBuffer(
          1,
          length,
          audio.sampleRate,
        );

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
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          now + 0.025,
        );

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
    },
    [],
  );

  const playTimerAlarm = useCallback(() => {
    const audioContext = audioContextRef.current;

    if (!audioContext || audioContext.state !== 'running') {
      playSound('win');
      return;
    }

    const startAt = audioContext.currentTime;

    for (let i = 0; i < 3; i++) {
      const beepStart = startAt + i * 0.45;

      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();

      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(880, beepStart);

      gain.gain.setValueAtTime(0.0001, beepStart);
      gain.gain.exponentialRampToValueAtTime(
        0.16,
        beepStart + 0.015,
      );
      gain.gain.setValueAtTime(0.16, beepStart + 0.25);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        beepStart + 0.32,
      );

      oscillator.connect(gain);
      gain.connect(audioContext.destination);

      oscillator.start(beepStart);
      oscillator.stop(beepStart + 0.34);
    }
  }, []);

  const [phase, setPhase] = useState<Phase>('idle');
  const [settings, setSettings] =
    useState<ScissorSplitSettings>(DEFAULT_SETTINGS);

  const [showSettings, setShowSettings] = useState(true);
  const [ballCountLive, setBallCountLive] = useState(1);
  const [generatedBallResult, setGeneratedBallResult] =
    useState<number | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (phase === 'idle' && ballsRef.current.length > 0) {
      const color = settings.ballColor;

      ballsRef.current = ballsRef.current.map((ball) => ({
        ...ball,
        color,
      }));
    }
  }, [settings.ballColor, phase]);

  const stopToIdle = useCallback(() => {
    const s = settingsRef.current;

    ballsRef.current = [makeIdleBall(s.ballColor)];

    ringAngleRef.current = 0;
    scissorAngleRef.current = 0;

    timerEndAtRef.current = 0;
    timerRemainingRef.current = 0;

    splitEffectsRef.current = [];

    setGeneratedBallResult(null);
    setBallCountLive(1);
    setPhase('idle');

    haptic('light');
  }, []);

  const startFromCenter = useCallback(() => {
    const s = settingsRef.current;

    const direction = Math.random() * Math.PI * 2;
    const speed = s.ballSpeed;

    ballsRef.current = [
      {
        x: 0,
        y: 0,
        vx: Math.cos(direction) * speed,
        vy: Math.sin(direction) * speed,
        color: s.ballColor,
        cutCooldown: 0,
        trapTime: 0,
      },
    ];

    ringAngleRef.current = 0;
    scissorAngleRef.current = 0;

    splitEffectsRef.current = [];

    setBallCountLive(1);
    setGeneratedBallResult(null);
    setPhase('running');

    haptic('light');

    if (s.timerEnabled) {
      timerEndAtRef.current =
        performance.now() + s.timerDurationSeconds * 1000;

      timerRemainingRef.current = s.timerDurationSeconds;
    } else {
      timerEndAtRef.current = 0;
      timerRemainingRef.current = 0;
    }

    void ensureSoundAudio().then(() => {
      playGameSound('start');
    });
  }, [ensureSoundAudio, playGameSound]);

  const reset = useCallback(() => {
    stopToIdle();
  }, [stopToIdle]);

  const update = useCallback(
    (dt: number) => {
      const s = settingsRef.current;

      if (timerEndAtRef.current > 0) {
        const remaining = Math.max(
          0,
          Math.ceil(
            (timerEndAtRef.current - performance.now()) / 1000,
          ),
        );

        timerRemainingRef.current = remaining;

        if (remaining <= 0) {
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
      const ballRadius = Math.max(
        3,
        Math.min(18, s.ballRadius),
      );

      const boundary = ringRadius - ballRadius;
      const simDt = Math.min(dt, 0.05);

      const ringOmega =
        s.ringRotationSpeed * s.ringRotationDirection;

      ringAngleRef.current += ringOmega * simDt;

      const scissorStart = scissorAngleRef.current;
      const scissorOmega = s.bladeSpeed;

      scissorAngleRef.current += scissorOmega * simDt;

      const bladeLength = Math.min(
        s.bladeLength,
        ringRadius * 0.88,
      );

      const bladeHalfWidth = Math.max(
        3,
        s.bladeThickness * 0.5,
      );

      const contactLimit = ballRadius + bladeHalfWidth;

      const next: Ball[] = [];

      for (const ball of balls) {
        ball.cutCooldown = Math.max(
          0,
          ball.cutCooldown - simDt,
        );

        const prevX = ball.x;
        const prevY = ball.y;

        const dx = ball.vx * simDt;
        const dy = ball.vy * simDt;

        const endX = prevX + dx;
        const endY = prevY + dy;

        const travel = Math.hypot(dx, dy);

        // The blades rotate in opposite directions.
        // Their relative angular movement is therefore twice the speed.
        const relativeBladeTravel =
          bladeLength *
          Math.abs(scissorOmega) *
          2 *
          simDt;

        // Adaptive swept sampling handles both fast-moving balls and
        // fast-moving blades without skipping the narrow cutting window.
        const samples = Math.max(
          12,
          Math.min(
            320,
            Math.ceil(
              Math.max(travel, relativeBladeTravel) /
              Math.max(0.75, ballRadius * 0.1),
            ),
          ),
        );

        type BladeHit = {
          t: number;
          blade: BladeSegment;
          hit: ReturnType<typeof distanceToSegment>;
        };

        type PairContacts = {
          a: BladeHit | null;
          b: BladeHit | null;
        };

        const pairContacts = new Map<number, PairContacts>();

        let bladeCollision: {
          x: number;
          y: number;
          t: number;
          blade: BladeSegment;
          hitX: number;
          hitY: number;
          distance: number;
        } | null = null;

        let cutAt: {
          x: number;
          y: number;
          bladeA: BladeSegment;
          bladeB: BladeSegment;
          t: number;
        } | null = null;

        // Sweep the ball through the frame and test each pair separately.
        for (
          let sample = 1;
          sample <= samples && !cutAt;
          sample++
        ) {
          const t = sample / samples;

          const px = prevX + dx * t;
          const py = prevY + dy * t;

          const frameAngle =
            scissorStart + scissorOmega * simDt * t;

          const blades = getBladeSegments(
            frameAngle,
            s.bladeCount,
            bladeLength,
            scissorOmega,
          );

          for (
            let pair = 0;
            pair < blades.length;
            pair += 2
          ) {
            const bladeA = blades[pair];
            const bladeB = blades[pair + 1];

            if (!bladeA || !bladeB) continue;

            const evaluation = evaluateBladeCut(
              px,
              py,
              bladeA,
              bladeB,
              {
                ballRadius,
                bladeHalfWidth,
                bladeThickness: s.bladeThickness,
                bladeLength,
              },
            );

            const {
              hitA,
              hitB,
              touchesA,
              touchesB,
              inCutZone,
            } = evaluation;

            // Keep normal single-blade collisions for bouncing.
            const candidates = [
              touchesA
                ? { blade: bladeA, hit: hitA }
                : null,
              touchesB
                ? { blade: bladeB, hit: hitB }
                : null,
            ].filter(
              (
                value,
              ): value is {
                blade: BladeSegment;
                hit: ReturnType<typeof distanceToSegment>;
              } => value !== null,
            );

            if (candidates.length && !bladeCollision) {
              const chosen = candidates.reduce((best, current) =>
                current.hit.distance < best.hit.distance
                  ? current
                  : best,
              );

              bladeCollision = {
                x: px,
                y: py,
                t,
                blade: chosen.blade,
                hitX: chosen.hit.x,
                hitY: chosen.hit.y,
                distance: chosen.hit.distance,
              };
            }

            // A cut is only possible outside the central pivot.
            // evaluateBladeCut checks the hub exclusion for both blade
            // contact points. It does not exclude the tips or middle.
            if (
              ball.cutCooldown <= 0 &&
              inCutZone &&
              (touchesA || touchesB)
            ) {
              let contacts = pairContacts.get(pair);

              if (!contacts) {
                contacts = {
                  a: null,
                  b: null,
                };

                pairContacts.set(pair, contacts);
              }

              const currentA: BladeHit = {
                t,
                blade: bladeA,
                hit: hitA,
              };

              const currentB: BladeHit = {
                t,
                blade: bladeB,
                hit: hitB,
              };

              if (touchesA) {
                contacts.a = currentA;
              }

              if (touchesB) {
                contacts.b = currentB;
              }

              // Both contacts must belong to the same scissor pair
              // and happen close together in the same closing movement.
              if (contacts.a && contacts.b) {
                const contactTimeDifference =
                  Math.abs(contacts.a.t - contacts.b.t) *
                  simDt;

                if (
                  contactTimeDifference <=
                  CUT_CONTACT_WINDOW_SECONDS
                ) {
                  // Recheck the hub exclusion using the recorded
                  // contact locations, not just the current sample.
                  const centerDistance = Math.hypot(px, py);

                  const hubRadius = Math.max(
                    7,
                    s.bladeThickness * 0.62,
                  );

                  const contactRadiusA = Math.hypot(
                    contacts.a.hit.x,
                    contacts.a.hit.y,
                  );

                  const contactRadiusB = Math.hypot(
                    contacts.b.hit.x,
                    contacts.b.hit.y,
                  );

                  const outsideHub =
                    centerDistance > hubRadius + ballRadius &&
                    contactRadiusA > hubRadius &&
                    contactRadiusB > hubRadius;

                  if (outsideHub) {
                    cutAt = {
                      x:
                        (contacts.a.hit.x +
                          contacts.b.hit.x) /
                        2,
                      y:
                        (contacts.a.hit.y +
                          contacts.b.hit.y) /
                        2,
                      bladeA: contacts.a.blade,
                      bladeB: contacts.b.blade,
                      t,
                    };

                    break;
                  }
                }
              }
            }
          }
        }

        // Successful cut: exactly one ball becomes two.
        if (cutAt && next.length < MAX_BALLS - 1) {
          const baseAngle =
            (cutAt.bladeA.angle + cutAt.bladeB.angle) / 2 +
            Math.PI / 2;

          const speed = s.ballSpeed;
          const spawnOffset = ballRadius + bladeHalfWidth + 2;

          const safeCenterRadius = Math.max(
            0,
            boundary - ballRadius - 2,
          );

          for (const side of [-1, 1]) {
            const angle =
              baseAngle +
              side * (0.18 + Math.random() * 0.12);

            let sx =
              cutAt.x + Math.cos(angle) * spawnOffset;

            let sy =
              cutAt.y + Math.sin(angle) * spawnOffset;

            const spawnDistance = Math.hypot(sx, sy);

            if (
              spawnDistance > safeCenterRadius &&
              spawnDistance > 0
            ) {
              sx =
                (sx / spawnDistance) * safeCenterRadius;

              sy =
                (sy / spawnDistance) * safeCenterRadius;
            }

            next.push({
              x: sx,
              y: sy,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed,
              color: ball.color,
              cutCooldown: CUT_COOLDOWN_SECONDS,
              trapTime: 0,
            });
          }

          const effectParticles: SplitParticle[] = [];

          for (let i = 0; i < 14; i++) {
            const angle =
              baseAngle + (Math.random() - 0.5) * 1.4;

            const particleSpeed =
              80 + Math.random() * 140;

            effectParticles.push({
              x: cutAt.x,
              y: cutAt.y,
              vx: Math.cos(angle) * particleSpeed,
              vy: Math.sin(angle) * particleSpeed,
            });
          }

          splitEffectsRef.current.push({
            x: cutAt.x,
            y: cutAt.y,
            angle: baseAngle,
            color: ball.color,
            start: performance.now(),
            particles: effectParticles,
          });

          playGameSound('split');
          haptic('light');

          continue;
        }

        // If no cut happened, bounce off the first blade touched.
        if (bladeCollision) {
          const {
            x: px,
            y: py,
            t,
            blade,
            hitX,
            hitY,
          } = bladeCollision;

          let nx = px - hitX;
          let ny = py - hitY;

          let normalLength = Math.hypot(nx, ny);

          if (normalLength < 1e-6) {
            nx = -Math.sin(blade.angle);
            ny = Math.cos(blade.angle);

            const pivotVx = -blade.omega * hitY;
            const pivotVy = blade.omega * hitX;

            const relativeDot =
              (ball.vx - pivotVx) * nx +
              (ball.vy - pivotVy) * ny;

            if (relativeDot > 0) {
              nx = -nx;
              ny = -ny;
            }

            normalLength = 1;
          }

          nx /= normalLength;
          ny /= normalLength;

          const incomingNormal =
            ball.vx * nx + ball.vy * ny;

          if (incomingNormal < 0) {
            ball.vx -= 2 * incomingNormal * nx;
            ball.vy -= 2 * incomingNormal * ny;
          }

          const outwardNormal =
            ball.vx * nx + ball.vy * ny;

          if (outwardNormal < s.ballSpeed * 0.22) {
            const correction =
              s.ballSpeed * 0.22 - outwardNormal;

            ball.vx += nx * correction;
            ball.vy += ny * correction;
          }

          const reboundSpeed = Math.hypot(
            ball.vx,
            ball.vy,
          );

          if (reboundSpeed > 1e-8) {
            ball.vx =
              (ball.vx / reboundSpeed) * s.ballSpeed;

            ball.vy =
              (ball.vy / reboundSpeed) * s.ballSpeed;
          } else {
            ball.vx = nx * s.ballSpeed;
            ball.vy = ny * s.ballSpeed;
          }

          ball.x = hitX + nx * (contactLimit + 3.5);
          ball.y = hitY + ny * (contactLimit + 3.5);

          const bladeSafeRadius = Math.max(
            0,
            boundary - 1.5,
          );

          const bladePosDist = Math.hypot(
            ball.x,
            ball.y,
          );

          if (
            bladePosDist > bladeSafeRadius &&
            bladePosDist > 0
          ) {
            ball.x =
              (ball.x / bladePosDist) * bladeSafeRadius;

            ball.y =
              (ball.y / bladePosDist) * bladeSafeRadius;
          }

          const remaining = simDt * (1 - t);

          ball.x += ball.vx * remaining;
          ball.y += ball.vy * remaining;

          const afterTravelDist = Math.hypot(
            ball.x,
            ball.y,
          );

          if (
            afterTravelDist > boundary - 1.5 &&
            afterTravelDist > 0
          ) {
            const wallNx = ball.x / afterTravelDist;
            const wallNy = ball.y / afterTravelDist;

            const outwardSpeed =
              ball.vx * wallNx + ball.vy * wallNy;

            if (outwardSpeed > 0) {
              ball.vx -= 2 * outwardSpeed * wallNx;
              ball.vy -= 2 * outwardSpeed * wallNy;
            }

            ball.x = wallNx * (boundary - 1.5);
            ball.y = wallNy * (boundary - 1.5);

            const wallBounceSpeed = Math.hypot(
              ball.vx,
              ball.vy,
            );

            if (wallBounceSpeed > 1e-8) {
              ball.vx =
                (ball.vx / wallBounceSpeed) * s.ballSpeed;

              ball.vy =
                (ball.vy / wallBounceSpeed) * s.ballSpeed;
            }
          }

          next.push(ball);
          playGameSound('bounce');

          continue;
        }

        // No blade contact: advance normally and check the outer ring.
        const a = dx * dx + dy * dy;
        const qb = 2 * (prevX * dx + prevY * dy);
        const qc =
          prevX * prevX +
          prevY * prevY -
          boundary * boundary;

        const disc = qb * qb - 4 * a * qc;

        let impactT = -1;

        if (a > 1e-12 && disc >= 0) {
          const root = Math.sqrt(disc);

          for (const t of [
            (-qb - root) / (2 * a),
            (-qb + root) / (2 * a),
          ]) {
            if (t >= 0 && t <= 1) {
              const ix = prevX + dx * t;
              const iy = prevY + dy * t;

              const distance = Math.hypot(ix, iy) || 1;

              if (
                (ball.vx * ix + ball.vy * iy) /
                distance >
                0
              ) {
                impactT = t;
                break;
              }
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

        const impactDist =
          Math.hypot(impactX, impactY) || 1;

        const nx = impactX / impactDist;
        const ny = impactY / impactDist;

        const radialVelocity =
          ball.vx * nx + ball.vy * ny;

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
    },
    [playGameSound, playTimerAlarm],
  );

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

    if (
      canvas.width !== pixelWidth ||
      canvas.height !== pixelHeight
    ) {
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

    const ballRadius = Math.max(
      3,
      Math.min(18, s.ballRadius),
    );

    c.fillStyle = '#0a0e1a';
    c.fillRect(0, 0, w, h);

    const glow = c.createRadialGradient(
      cx,
      cy,
      0,
      cx,
      cy,
      ringRadius * 1.5,
    );

    glow.addColorStop(0, 'rgba(139,92,246,0.08)');
    glow.addColorStop(1, 'rgba(10,14,26,0)');

    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);

    c.strokeStyle = '#8b5cf6';
    c.lineWidth = 3.6;

    c.beginPath();
    c.arc(cx, cy, ringRadius, 0, Math.PI * 2);
    c.stroke();

    c.save();
    c.translate(cx, cy);

    const bladeLength = Math.min(
      s.bladeLength,
      ringRadius * 0.88,
    );

    const blades = getBladeSegments(
      scissorAngleRef.current,
      s.bladeCount,
      bladeLength,
      s.bladeSpeed,
    );

    for (const blade of blades) {
      drawMetalBlade(c, blade, s.bladeThickness);
    }

    const hub = c.createRadialGradient(
      -3,
      -3,
      1,
      0,
      0,
      Math.max(9, s.bladeThickness * 0.9),
    );

    hub.addColorStop(0, '#f8fafc');
    hub.addColorStop(0.35, '#aeb9ce');
    hub.addColorStop(0.75, '#59657d');
    hub.addColorStop(1, '#252d40');

    c.fillStyle = hub;
    c.beginPath();
    c.arc(
      0,
      0,
      Math.max(7, s.bladeThickness * 0.62),
      0,
      Math.PI * 2,
    );
    c.fill();

    c.strokeStyle = 'rgba(255,255,255,0.65)';
    c.lineWidth = 1.2;

    c.beginPath();
    c.arc(
      0,
      0,
      Math.max(3, s.bladeThickness * 0.22),
      0,
      Math.PI * 2,
    );
    c.stroke();

    c.restore();

    for (const ball of ballsRef.current) {
      c.fillStyle = ball.color;
      c.shadowColor = ball.color;
      c.shadowBlur = 7;

      c.beginPath();
      c.arc(
        cx + ball.x,
        cy + ball.y,
        ballRadius,
        0,
        Math.PI * 2,
      );
      c.fill();

      c.shadowBlur = 0;
      c.lineWidth = 1;
      c.strokeStyle = 'rgba(8, 12, 24, 0.95)';
      c.stroke();
    }

    const nowMs = performance.now();
    const effects = splitEffectsRef.current;
    const kept: typeof effects = [];

    for (const eff of effects) {
      const age = (nowMs - eff.start) / 1000;

      if (age > 0.55) continue;

      kept.push(eff);

      const fade = Math.max(0, 1 - age / 0.55);

      c.save();
      c.translate(cx, cy);

      const squash = Math.max(0, 1 - age / 0.12);

      if (squash > 0) {
        c.globalAlpha = squash * 0.6;
        c.fillStyle = eff.color;

        c.beginPath();
        c.ellipse(
          eff.x,
          eff.y,
          ballRadius * 1.6,
          ballRadius * 0.6,
          eff.angle,
          0,
          Math.PI * 2,
        );
        c.fill();
      }

      c.globalAlpha = fade * 0.9;
      c.strokeStyle = '#ffffff';
      c.lineWidth = 2.5;

      c.beginPath();

      const lineLen =
        ballRadius * 2.2 * Math.min(1, age / 0.05);

      c.moveTo(
        eff.x - Math.cos(eff.angle) * lineLen,
        eff.y - Math.sin(eff.angle) * lineLen,
      );

      c.lineTo(
        eff.x + Math.cos(eff.angle) * lineLen,
        eff.y + Math.sin(eff.angle) * lineLen,
      );

      c.stroke();

      c.globalAlpha = fade;

      for (const particle of eff.particles) {
        const px = eff.x + particle.vx * age;
        const py =
          eff.y +
          particle.vy * age +
          0.5 * 200 * age * age;

        c.fillStyle = eff.color;

        c.beginPath();
        c.arc(
          px,
          py,
          Math.max(1, 2.5 * fade),
          0,
          Math.PI * 2,
        );
        c.fill();
      }

      c.restore();
    }

    splitEffectsRef.current = kept;

    const activeBallCount = ballsRef.current.length;

    c.fillStyle = '#e2e8f0';
    c.font = 'bold 14px system-ui, -apple-system, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';

    c.fillText(
      `${activeBallCount}`,
      cx,
      Math.min(cy + ringRadius + 18, h - 10),
    );

    if (
      phaseRef.current === 'running' &&
      s.timerEnabled
    ) {
      const seconds = timerRemainingRef.current;

      const minutes = Math.floor(seconds / 60);
      const remainingSeconds = seconds % 60;

      const digitalTime =
        `${String(minutes).padStart(2, '0')}:` +
        `${String(remainingSeconds).padStart(2, '0')}`;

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

  const loop = useCallback(
    (timestamp: number) => {
      if (phaseRef.current === 'running') {
        if (lastTimeRef.current === 0) {
          lastTimeRef.current = timestamp;
        }

        const dt = Math.min(
          (timestamp - lastTimeRef.current) / 1000,
          0.05,
        );

        lastTimeRef.current = timestamp;

        update(dt);
      } else {
        lastTimeRef.current = 0;
      }

      draw();

      animationRef.current = requestAnimationFrame(loop);
    },
    [update, draw],
  );

  useEffect(() => {
    animationRef.current = requestAnimationFrame(loop);

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [loop]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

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

  const handleSettingChange = (
    key: keyof ScissorSplitSettings,
    value: any,
  ) => {
    setSettings((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const handleCanvasPointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ) => {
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
      if (
        phaseRef.current === 'idle' ||
        phaseRef.current === 'finished'
      ) {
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
        <button
          onClick={onExit}
          className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-300 active:scale-95"
          aria-label="Back to lobby"
        >
          ← Lobby
        </button>

        <button
          onClick={() => setShowSettings((v) => !v)}
          className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-300 active:scale-95"
        >
          {showSettings ? '⚙️ Hide' : '⚙️ Settings'}
        </button>

        <button
          onClick={reset}
          className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-rose-300 active:scale-95"
          aria-label="Reset"
        >
          ↻ Reset
        </button>
      </div>

      {showSettings ? (
        <div className="max-h-[42%] min-h-0 shrink-0 overflow-y-auto rounded-3xl bg-panel p-4 shadow-card space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Balls</span>
            <span className="text-sm font-bold text-neon-cyan">
              {ballCountLive}
            </span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Ball speed
              </label>
              <span className="text-xs font-bold text-white">
                {settings.ballSpeed}
              </span>
            </div>

            <input
              type="range"
              min="100"
              max="400"
              step="10"
              value={settings.ballSpeed}
              onChange={(e) =>
                handleSettingChange(
                  'ballSpeed',
                  parseInt(e.target.value),
                )
              }
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Ring rotation speed
              </label>
              <span className="text-xs font-bold text-white">
                {settings.ringRotationSpeed.toFixed(1)}
              </span>
            </div>

            <input
              type="range"
              min="0"
              max="3"
              step="0.1"
              value={settings.ringRotationSpeed}
              onChange={(e) =>
                handleSettingChange(
                  'ringRotationSpeed',
                  parseFloat(e.target.value),
                )
              }
              className="w-full"
            />
          </div>

          <div className="flex items-center justify-between">
            <label className="text-xs text-slate-400">
              Ring direction
            </label>

            <button
              onClick={() =>
                handleSettingChange(
                  'ringRotationDirection',
                  settings.ringRotationDirection === 1
                    ? -1
                    : 1,
                )
              }
              className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95"
            >
              {settings.ringRotationDirection === 1
                ? '↻ Clockwise'
                : '↺ Counter'}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Blade Count (scissor pairs)
              </label>
              <span className="text-xs font-bold text-white">
                {settings.bladeCount}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  handleSettingChange(
                    'bladeCount',
                    Math.max(1, settings.bladeCount - 1),
                  )
                }
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-white active:scale-95"
                aria-label="Decrease blade count"
              >
                −
              </button>

              <span className="text-xs font-bold text-slate-400">
                ({settings.bladeCount * 2} blades)
              </span>

              <button
                onClick={() =>
                  handleSettingChange(
                    'bladeCount',
                    Math.min(12, settings.bladeCount + 1),
                  )
                }
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-white active:scale-95"
                aria-label="Increase blade count"
              >
                +
              </button>
            </div>

            <p className="mt-1 text-xs text-slate-400">
              Each pair has two blades rotating in opposite directions.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Blade length
              </label>
              <span className="text-xs font-bold text-white">
                {settings.bladeLength}
              </span>
            </div>

            <input
              type="range"
              min="50"
              max="200"
              step="10"
              value={settings.bladeLength}
              onChange={(e) =>
                handleSettingChange(
                  'bladeLength',
                  parseInt(e.target.value),
                )
              }
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Blade thickness
              </label>
              <span className="text-xs font-bold text-white">
                {settings.bladeThickness}
              </span>
            </div>

            <input
              type="range"
              min="5"
              max="30"
              step="1"
              value={settings.bladeThickness}
              onChange={(e) =>
                handleSettingChange(
                  'bladeThickness',
                  parseInt(e.target.value),
                )
              }
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Blade movement speed
              </label>
              <span className="text-xs font-bold text-white">
                {settings.bladeSpeed.toFixed(1)} rad/s
              </span>
            </div>

            <input
              type="range"
              min="0.2"
              max="8"
              step="0.1"
              value={settings.bladeSpeed}
              onChange={(e) =>
                handleSettingChange(
                  'bladeSpeed',
                  parseFloat(e.target.value),
                )
              }
              className="w-full"
            />

            <p className="mt-1 text-xs text-slate-400">
              Controls how quickly the two blades rotate in opposite directions.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Ball size
              </label>
              <span className="text-xs font-bold text-white">
                {settings.ballRadius} px
              </span>
            </div>

            <input
              type="range"
              min="3"
              max="18"
              step="1"
              value={settings.ballRadius}
              onChange={(e) =>
                handleSettingChange(
                  'ballRadius',
                  parseInt(e.target.value),
                )
              }
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Ball colour
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {COLOR_PRESETS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() =>
                    handleSettingChange('ballColor', color)
                  }
                  aria-label={`Ball colour ${color}`}
                  className={`h-7 w-7 rounded-full border-2 transition-transform active:scale-90 ${settings.ballColor.toLowerCase() ===
                      color.toLowerCase()
                      ? 'border-white scale-110'
                      : 'border-transparent'
                    }`}
                  style={{ background: color }}
                />
              ))}

              <label
                className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full border border-dashed border-white/40 active:scale-90"
                style={{
                  background:
                    'conic-gradient(#ff5f6d, #ffc371, #f9f871, #6ee7b7, #5eead4, #60a5fa, #a78bfa, #f472b6, #ff5f6d)',
                }}
                title="Custom colour"
              >
                <input
                  type="color"
                  value={settings.ballColor}
                  onChange={(e) =>
                    handleSettingChange(
                      'ballColor',
                      e.target.value,
                    )
                  }
                  aria-label="Custom ball colour"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />

                <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-black text-white drop-shadow">
                  +
                </span>
              </label>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Sound
              </label>

              <button
                type="button"
                onClick={() => {
                  const next = !settings.soundEnabled;

                  handleSettingChange('soundEnabled', next);
                  setMuted(!next);
                }}
                className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95"
              >
                {settings.soundEnabled ? '🔊 On' : '🔇 Muted'}
              </button>
            </div>
          </div>

          {settings.timerEnabled ? (
            <div className="space-y-2 rounded-xl bg-navy/70 px-3 py-2">
              <div className="flex items-center justify-between">
                <label className="text-xs text-slate-400">
                  Round duration
                </label>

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
                  handleSettingChange(
                    'timerDurationSeconds',
                    parseInt(e.target.value, 10),
                  )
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
              <label className="text-xs text-slate-400">
                Timer mode
              </label>
            </div>

            <button
              type="button"
              onClick={() =>
                handleSettingChange(
                  'timerEnabled',
                  !settings.timerEnabled,
                )
              }
              aria-pressed={settings.timerEnabled}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold active:scale-95 ${settings.timerEnabled
                  ? 'bg-neon-cyan text-navy'
                  : 'bg-slate-700 text-slate-200'
                }`}
            >
              {settings.timerEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">
                Balls
              </label>
            </div>

            <span className="text-sm font-bold text-neon-cyan">
              {ballCountLive}
            </span>
          </div>
        </div>
      ) : null}

      <div className="flex min-h-[220px] min-w-0 flex-1 items-stretch justify-stretch overflow-hidden">
        <div
          ref={containerRef}
          className="relative h-full min-h-[220px] w-full min-w-0 flex-1 overflow-hidden"
        >
          <canvas
            ref={canvasRef}
            className="absolute inset-0 block h-full w-full rounded-2xl"
            style={{ touchAction: 'none' }}
            onPointerDown={handleCanvasPointerDown}
          />

          {phase === 'finished' &&
            generatedBallResult !== null ? (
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