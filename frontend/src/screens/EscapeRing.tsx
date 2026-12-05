
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { playSound, useAudioScope, unlockAudio, setMuted } from '../audio';

type Phase = 'idle' | 'running' | 'finished';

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
    gapSize: number;
    ballColor: string;
    soundEnabled: boolean;
    ballRadius: number;
    timerEnabled: boolean;
    timerDurationSeconds: number;
};

const DEFAULT_SETTINGS: Settings = {
    ballSpeed: 200,
    ringRotationSpeed: 1.0,
    ringRotationDirection: 1,
    gapSize: 0.4,
    ballColor: '#22d3ee',
    soundEnabled: true,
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

const BALL_RADIUS_MIN = 3;
const BALL_RADIUS_MAX = 14;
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
    return {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        color,
        escaped: false,
        escapeTime: 0,
    };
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

    const ballsRef = useRef<Ball[]>([
        makeIdleBall(DEFAULT_SETTINGS.ballColor),
    ]);

    const ringAngleRef = useRef(0);
    const phaseRef = useRef<Phase>('idle');
    const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
    const lastTimeRef = useRef(0);
    const escapedCountRef = useRef(0);

    const collisionAudioContextRef = useRef<AudioContext | null>(null);
    const lastCollisionSoundAtRef = useRef(0);

    const timerEndAtRef = useRef(0);
    const generatedBallCountRef = useRef(1);
    const timerRemainingRef = useRef(0);

    const [phase, setPhase] = useState<Phase>('idle');
    const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
    const [showSettings, setShowSettings] = useState(true);
    const [escapedCount, setEscapedCount] = useState(0);
    const [ballCountLive, setBallCountLive] = useState(1);
    const [generatedBallResult, setGeneratedBallResult] = useState<number | null>(null);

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

    const unlockCollisionAudio = useCallback(() => {
        const AudioContextConstructor =
            window.AudioContext ||
            (window as Window & {
                webkitAudioContext?: typeof AudioContext;
            }).webkitAudioContext;

        if (!AudioContextConstructor) return;

        try {
            if (!collisionAudioContextRef.current) {
                collisionAudioContextRef.current = new AudioContextConstructor();
            }

            const audioContext = collisionAudioContextRef.current;

            if (audioContext.state === 'suspended') {
                void audioContext.resume().catch(() => { });
            }
        } catch {
            // The shared sound system remains available as a fallback.
        }
    }, []);

    const playMetallicCollision = useCallback(() => {
        const nowMs = performance.now();

        if (nowMs - lastCollisionSoundAtRef.current < 55) return;

        lastCollisionSoundAtRef.current = nowMs;

        const audioContext = collisionAudioContextRef.current;

        if (!audioContext || audioContext.state !== 'running') {
            playSound('metallicTap');
            return;
        }

        const startAt = audioContext.currentTime;

        const partials = [
            { frequency: 620, level: 0.095 },
            { frequency: 923, level: 0.060 },
            { frequency: 1380, level: 0.038 },
            { frequency: 2210, level: 0.020 },
        ];

        for (const partial of partials) {
            const oscillator = audioContext.createOscillator();
            const envelope = audioContext.createGain();

            oscillator.type = 'sine';

            oscillator.frequency.setValueAtTime(
                partial.frequency,
                startAt,
            );

            oscillator.frequency.exponentialRampToValueAtTime(
                partial.frequency * 0.72,
                startAt + 0.22,
            );

            envelope.gain.setValueAtTime(0.0001, startAt);

            envelope.gain.exponentialRampToValueAtTime(
                partial.level,
                startAt + 0.006,
            );

            envelope.gain.exponentialRampToValueAtTime(
                0.0001,
                startAt + 0.24,
            );

            oscillator.connect(envelope);
            envelope.connect(audioContext.destination);

            oscillator.start(startAt);
            oscillator.stop(startAt + 0.25);
        }
    }, []);

    const playTimerAlarm = useCallback(() => {
        const audioContext = collisionAudioContextRef.current;

        if (!audioContext || audioContext.state !== 'running') {
            playSound('win');
            return;
        }

        const startAt = audioContext.currentTime;

        // Three short alarm beeps.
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
            gain.gain.setValueAtTime(
                0.16,
                beepStart + 0.25,
            );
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

    const stopToIdle = useCallback(() => {
        const s = settingsRef.current;

        ballsRef.current = [makeIdleBall(s.ballColor)];

        ringAngleRef.current = 0;
        escapedCountRef.current = 0;

        setEscapedCount(0);
        setBallCountLive(1);

        timerEndAtRef.current = 0;
        generatedBallCountRef.current = 1;
        timerRemainingRef.current = 0;

        setGeneratedBallResult(null);

        phaseRef.current = 'idle';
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

        generatedBallCountRef.current = 1;
        setGeneratedBallResult(null);

        timerEndAtRef.current = s.timerEnabled
            ? performance.now() + s.timerDurationSeconds * 1000
            : 0;

        timerRemainingRef.current = s.timerEnabled
            ? s.timerDurationSeconds
            : 0;

        phaseRef.current = 'running';
        setPhase('running');

        haptic('light');

        if (s.soundEnabled) {
            playSound('start');
        }
    }, []);

    const reset = useCallback(() => {
        stopToIdle();
    }, [stopToIdle]);

    const update = useCallback((dt: number) => {
        const s = settingsRef.current;
        const timerEndAt = timerEndAtRef.current;

        // Timer countdown and automatic round completion.
        if (timerEndAt > 0) {
            const remaining = Math.max(
                0,
                Math.ceil((timerEndAt - performance.now()) / 1000),
            );

            timerRemainingRef.current = remaining;

            if (remaining <= 0) {
                // Set to zero first so the alarm can only trigger once.
                timerEndAtRef.current = 0;

                phaseRef.current = 'finished';
                setPhase('finished');

                setGeneratedBallResult(generatedBallCountRef.current);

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
        const B = ringRadius - s.ballRadius;
        const gapSize = s.gapSize;
        const simSpeed = 1;

        const ringAngleStart = ringAngleRef.current;
        const rotationPerSecond =
            s.ringRotationSpeed * s.ringRotationDirection;

        ringAngleRef.current += rotationPerSecond * dt * simSpeed;

        const next: Ball[] = [];
        let anyEscaped = false;

        const now = performance.now();

        for (const ball of balls) {
            if (ball.escaped) {
                ball.x += ball.vx * dt * simSpeed;
                ball.y += ball.vy * dt * simSpeed;

                if (now - ball.escapeTime < ESCAPE_EFFECT_MS) {
                    next.push(ball);
                }

                continue;
            }

            const dist = Math.hypot(ball.x, ball.y);

            if (dist >= B) {
                const nx = dist > 1e-9 ? ball.x / dist : 1;
                const ny = dist > 1e-9 ? ball.y / dist : 0;

                const radialVelocity = ball.vx * nx + ball.vy * ny;
                const angle = Math.atan2(ball.y, ball.x);

                const ringAngleNow = normAngle(ringAngleStart);

                const currentlyInGap =
                    angularDist(angle, ringAngleNow) < gapSize / 2;

                if (currentlyInGap && radialVelocity > 0) {
                    ball.x += ball.vx * dt * simSpeed;
                    ball.y += ball.vy * dt * simSpeed;

                    if (
                        Math.hypot(ball.x, ball.y) >
                        ringRadius + s.ballRadius
                    ) {
                        ball.escaped = true;
                        ball.escapeTime = now;

                        escapedCountRef.current++;
                        anyEscaped = true;
                    }

                    next.push(ball);
                    continue;
                }

                if (radialVelocity > 0) {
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
                ringAngleStart +
                rotationPerSecond * impactT * dt * simSpeed,
            );

            const inGap =
                angularDist(impactAngle, impactRingAngle) < gapSize / 2;

            if (inGap) {
                ball.x = endX;
                ball.y = endY;

                if (
                    Math.hypot(ball.x, ball.y) >
                    ringRadius + s.ballRadius
                ) {
                    ball.escaped = true;
                    ball.escapeTime = now;

                    escapedCountRef.current++;
                    anyEscaped = true;
                }

                next.push(ball);
                continue;
            }

            const incomingSpeed =
                Math.hypot(ball.vx, ball.vy) || s.ballSpeed;

            const inwardX = -nx;
            const inwardY = -ny;

            const tx = -ny;
            const ty = nx;

            const randomAngle =
                (Math.random() * 2 - 1) * (Math.PI / 4);

            const reboundSpeed =
                incomingSpeed * (0.8 + Math.random() * 0.4);

            const tangentialFactor = Math.sin(randomAngle);
            const radialFactor = Math.cos(randomAngle);

            ball.vx =
                inwardX * reboundSpeed * radialFactor +
                tx * reboundSpeed * tangentialFactor;

            ball.vy =
                inwardY * reboundSpeed * radialFactor +
                ty * reboundSpeed * tangentialFactor;

            const safeRadius = Math.max(0, B - 12);

            ball.x = nx * safeRadius;
            ball.y = ny * safeRadius;

            if (s.soundEnabled) {
                playMetallicCollision();
            }

            const activeQueued = next.reduce(
                (count, item) => count + (item.escaped ? 0 : 1),
                0,
            );

            const ballIndex = balls.indexOf(ball);

            const activeRemaining = balls
                .slice(ballIndex + 1)
                .reduce(
                    (count, item) => count + (item.escaped ? 0 : 1),
                    0,
                );

            if (activeQueued + activeRemaining + 2 <= MAX_BALLS) {
                const splitTx = -ny;
                const splitTy = nx;

                const splitAngle = 0.08;

                generatedBallCountRef.current += 2;

                for (const side of [-1, 1]) {
                    const angle = randomAngle + side * splitAngle;

                    const radial = reboundSpeed * Math.cos(angle);
                    const tangent = reboundSpeed * Math.sin(angle);

                    const spawnRadius = Math.max(0, B - 12);
                    const tangentOffset = side * 2.5;

                    next.push({
                        x:
                            nx * spawnRadius +
                            splitTx * tangentOffset,

                        y:
                            ny * spawnRadius +
                            splitTy * tangentOffset,

                        vx:
                            inwardX * radial +
                            splitTx * tangent,

                        vy:
                            inwardY * radial +
                            splitTy * tangent,

                        color: ball.color,
                        escaped: false,
                        escapeTime: 0,
                    });
                }
            } else {
                next.push(ball);
            }
        }

        ballsRef.current = next;

        setBallCountLive(
            next.filter((ball) => !ball.escaped).length,
        );

        if (anyEscaped) {
            haptic('success');

            if (s.soundEnabled) {
                playSound('win');
            }
        }

        setEscapedCount(escapedCountRef.current);
    }, [playMetallicCollision, playTimerAlarm]);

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

        const ctx2 = canvas.getContext('2d');

        if (!ctx2) return;

        ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);

        const cx = w / 2;
        const cy = h / 2 - 20;

        const ringRadius = Math.min(w, h) * 0.38;
        const s = settingsRef.current;

        ctx2.fillStyle = '#0a0e1a';
        ctx2.fillRect(0, 0, w, h);

        const grad = ctx2.createRadialGradient(
            cx,
            cy,
            0,
            cx,
            cy,
            ringRadius * 1.5,
        );

        grad.addColorStop(0, 'rgba(139, 92, 246, 0.08)');
        grad.addColorStop(1, 'rgba(10, 14, 26, 0)');

        ctx2.fillStyle = grad;
        ctx2.fillRect(0, 0, w, h);

        const gapSize = s.gapSize;
        const gapCenter = ringAngleRef.current;

        const startAngle = gapCenter + gapSize / 2;
        const endAngle =
            gapCenter + Math.PI * 2 - gapSize / 2;

        ctx2.strokeStyle = '#8b5cf6';
        ctx2.lineWidth = 3.63;

        ctx2.beginPath();
        ctx2.arc(
            cx,
            cy,
            ringRadius,
            startAngle,
            endAngle,
        );
        ctx2.stroke();

        const activeBallCount = ballsRef.current.filter(
            (ball) => !ball.escaped,
        ).length;

        const counterY = Math.min(
            cy + ringRadius + 14,
            h - 40,
        );

        // Ball counter.
        ctx2.save();

        ctx2.fillStyle = '#e2e8f0';
        ctx2.font = 'bold 15px system-ui, -apple-system, sans-serif';
        ctx2.textAlign = 'center';
        ctx2.textBaseline = 'middle';

        ctx2.fillText(
            `${activeBallCount}`,
            cx,
            counterY,
        );

        ctx2.restore();

        // Digital countdown below the ball counter.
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

            ctx2.save();

            ctx2.fillStyle =
                seconds <= 5 ? '#fb7185' : '#22d3ee';

            ctx2.font = 'bold 24px monospace';
            ctx2.textAlign = 'center';
            ctx2.textBaseline = 'middle';

            ctx2.shadowColor =
                seconds <= 5 ? '#fb7185' : '#22d3ee';

            ctx2.shadowBlur = 14;

            ctx2.fillText(
                digitalTime,
                cx,
                Math.min(counterY + 25, h - 12),
            );

            ctx2.restore();
        }

        // Draw all balls.
        for (const ball of ballsRef.current) {
            ctx2.fillStyle = ball.color;

            ctx2.beginPath();

            ctx2.arc(
                cx + ball.x,
                cy + ball.y,
                s.ballRadius,
                0,
                Math.PI * 2,
            );

            ctx2.fill();

            ctx2.shadowBlur = 0;
            ctx2.lineWidth = 1;
            ctx2.strokeStyle = 'rgba(8, 12, 24, 0.95)';

            ctx2.stroke();
        }
    }, []);

    const loop = useCallback((timestamp: number) => {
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
    }, [update, draw]);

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

    const handleSettingChange = <K extends keyof Settings,>(
        key: K,
        value: Settings[K],
    ) => {
        setSettings((prev) => ({
            ...prev,
            [key]: value,
        }));
    };

    const handleCanvasPointerDown = (
        e: PointerEvent<HTMLCanvasElement>,
    ) => {
        unlockAudio();
        unlockCollisionAudio();

        const canvas = canvasRef.current;

        if (!canvas) return;

        const rect = canvas.getBoundingClientRect();

        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        const cx = rect.width / 2;
        const cy = rect.height / 2 - 20;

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
                <div className="max-h-[55%] min-h-0 shrink-0 overflow-y-auto rounded-3xl bg-panel p-4 shadow-card space-y-3">
                    <div className="flex items-center justify-between rounded-xl bg-navy px-3 py-2">
                        <div className="min-w-0">
                            <div className="text-xs font-semibold text-white">
                                Timer mode
                            </div>

                            <div className="text-[11px] text-slate-400">
                                Automatically ends the round
                            </div>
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

                    <div className="flex items-center justify-between">
                        <span className="text-xs text-slate-400">
                            Balls
                        </span>

                        <span className="text-sm font-bold text-neon-cyan">
                            {ballCountLive} | escaped {escapedCount}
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
                                    parseInt(e.target.value, 10),
                                )
                            }
                            className="w-full"
                        />
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="text-xs text-slate-400">
                                Ball size
                            </label>

                            <span className="text-xs font-bold text-white">
                                {settings.ballRadius}px radius
                            </span>
                        </div>

                        <input
                            type="range"
                            min={BALL_RADIUS_MIN}
                            max={BALL_RADIUS_MAX}
                            step="1"
                            value={settings.ballRadius}
                            onChange={(e) =>
                                handleSettingChange(
                                    'ballRadius',
                                    parseInt(e.target.value, 10),
                                )
                            }
                            className="w-full"
                            aria-label="Ball size"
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
                                Gap size
                            </label>

                            <span className="text-xs font-bold text-white">
                                {(settings.gapSize * 57.3).toFixed(0)}°
                            </span>
                        </div>

                        <input
                            type="range"
                            min="0.2"
                            max="1.0"
                            step="0.05"
                            value={settings.gapSize}
                            onChange={(e) =>
                                handleSettingChange(
                                    'gapSize',
                                    parseFloat(e.target.value),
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
                            {COLOR_PRESETS.map((c) => (
                                <button
                                    key={c}
                                    type="button"
                                    onClick={() =>
                                        handleSettingChange('ballColor', c)
                                    }
                                    aria-label={`Ball colour ${c}`}
                                    className={`h-7 w-7 rounded-full border-2 transition-transform active:scale-90 ${settings.ballColor.toLowerCase() ===
                                        c.toLowerCase()
                                        ? 'border-white scale-110'
                                        : 'border-transparent'
                                        }`}
                                    style={{ background: c }}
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

                    <div className="flex items-center justify-between">
                        <label className="text-xs text-slate-400">
                            Sound
                        </label>

                        <button
                            type="button"
                            onClick={() => {
                                const next = !settings.soundEnabled;

                                handleSettingChange(
                                    'soundEnabled',
                                    next,
                                );

                                setMuted(!next);
                            }}
                            className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95"
                        >
                            {settings.soundEnabled
                                ? '🔊 On'
                                : '🔇 Muted'}
                        </button>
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
                                    Total balls generated
                                </div>

                                <div className="mt-4 text-xs text-slate-400">
                                    Tap the centre of the ring or press Reset to play again
                                </div>
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
