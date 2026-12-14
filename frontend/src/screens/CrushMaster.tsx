import { useCallback, useEffect, useRef, useState } from 'react';
import { playSound, useAudioScope, setMuted, isMuted, unlockAudio } from '../audio';
import type { SoundName } from '../audio/audioConfig';
import { OBJECT_CONFIGS, OBJECT_ORDER, type ObjectType, type ObjectConfig } from '../games/crush-master/crushMaster.types';
import {
  computeDeformation,
  pressureAt,
  spawnFragments,
  spawnParticles,
  stepFragments,
  stepParticles,
  clamp01,
  lerp,
  drawPressureGraph,

  type Fragment,
  type Particle,
} from '../games/crush-master/crushAnimations';

type Phase = 'ready' | 'descending' | 'crushing' | 'holding' | 'retracting' | 'done';

const HOLD_MS = 400;
const MAX_SAMPLES = 180;

const GLASS_LIKE = new Set(['shatter', 'marble-shatter', 'mug-shatter']);

/** Slow start, steady middle, gentle stop. Input and output are 0..1. */
function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

interface StageGeom { floorY: number; objTop: number; raisedBottom: number; }

/** Real plate geometry for a canvas height H and an undeformed object height. */
function stageGeometry(H: number, objH: number): StageGeom {
  const floorY = H * 0.84;
  const objTop = floorY - objH;
  const topY = H * 0.06;
  const travel = Math.min(260, Math.max(150, H * 0.34));
  let raisedBottom = objTop - travel;
  const minRaised = topY + 124;
  if (raisedBottom < minRaised) raisedBottom = minRaised;
  if (raisedBottom > objTop - 40) raisedBottom = objTop - 40;
  return { floorY, objTop, raisedBottom };
}

/** Downward travel time from the travel distance: about 1.5-2.5 seconds. */
function descendDurationMs(distancePx: number): number {
  return Math.min(2500, Math.max(1500, Math.round((Math.max(0, distancePx) / 70) * 1000)));
}

/** Upward return time from the distance the plate must climb back. */
function retractDurationMs(distancePx: number): number {
  return Math.min(1800, Math.max(900, Math.round((Math.max(0, distancePx) / 95) * 1000)));
}

function fmt(v: number): string { return v.toFixed(1).padStart(5, '0'); }

function breakSound(cfg: ObjectConfig): SoundName {
  switch (cfg.behaviour) {
    case 'shatter': case 'marble-shatter': case 'mug-shatter': return 'glassBreak';
    case 'crack-split': case 'concrete-crack': case 'pencil-crack': return 'blocked';
    case 'egg-crack': case 'chocolate-snap': return 'plasticCrack';
    default: return cfg.soundName;
  }
}

function fragCount(cfg: ObjectConfig): number {
  if (cfg.behaviour === 'marble-shatter') return 20;
  if (cfg.behaviour === 'shatter' || cfg.behaviour === 'mug-shatter') return 26;
  if (cfg.behaviour === 'concrete-crack') return 16;
  if (cfg.behaviour === 'crack-split') return 10;
  if (cfg.behaviour === 'pencil-crack') return 8;
  return 12;
}

const DIMS: Record<ObjectType, { w: number; h: number }> = {
  slime: { w: 110, h: 70 },
  tennisBall: { w: 106, h: 82 },
  rubberBall: { w: 100, h: 100 },
  rubberDuck: { w: 92, h: 72 },
  basketball: { w: 200, h: 220 },
  plasticBottle: { w: 64, h: 140 },
  plasticToy: { w: 82, h: 96 },
  aluminiumCan: { w: 72, h: 120 },
  sodaCan: { w: 65, h: 123 },
  glassBottle: { w: 64, h: 140 },
  glassMarble: { w: 28, h: 28 },
  woodenBlock: { w: 110, h: 80 },
  woodenPencil: { w: 62, h: 14 },
  ceramicMug: { w: 84, h: 96 },
  cardboardBox: { w: 98, h: 64 },
  egg: { w: 48, h: 54 },
  sponge: { w: 74, h: 28 },
  chocolateBar: { w: 78, h: 22 },
  steelPipe: { w: 96, h: 96 },
  concreteBlock: { w: 110, h: 110 },
  metalBlock: { w: 120, h: 85 },
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function CrushMasterScreen({ onExit }: { onExit: () => void }) {
  useAudioScope();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef(0);
  const brokeRef = useRef(false);
  const contactDoneRef = useRef(false);
  const stressLastRef = useRef(0);
  const dimsRef = useRef(DIMS.slime);
  const runningRef = useRef(false);
  const cfgRef = useRef<ObjectConfig>(OBJECT_CONFIGS.slime);
  const fragmentsRef = useRef<Fragment[]>([]);
  const particlesRef = useRef<Particle[]>([]);

  const [selected, setSelected] = useState<ObjectType>('slime');
  const [showMenu, setShowMenu] = useState(true);
  const [phase, setPhase] = useState<Phase>('ready');
  const [progress, setProgress] = useState(0);
  const [retractProgress, setRetractProgress] = useState(0);
  const [descend, setDescend] = useState(0);
  const [peakMPa, setPeakMPa] = useState(0);
  const [graph, setGraph] = useState<number[]>([]);
  const [muted, setMutedState] = useState(() => isMuted());

  const cfg: ObjectConfig = OBJECT_CONFIGS[selected];
  cfgRef.current = cfg;
  const dims = DIMS[selected];
  dimsRef.current = dims;
  const inCrush = phase === 'crushing' || phase === 'holding';
  const deformation = computeDeformation(cfg, inCrush || progress > 0 ? progress : 0, phase === 'retracting' || phase === 'done' ? retractProgress : 0);
  const pressureNow = phase === 'descending' || phase === 'ready' ? 0 : deformation.pressureMPa;
  const shownPressure = phase === 'done' ? deformation.pressureMPa : pressureNow;
  const shownPeak = phase === 'done' ? Math.max(peakMPa, deformation.peakPressureMPa) : deformation.peakPressureMPa;

  const cancelLoop = useCallback(() => {
    runningRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => cancelLoop, [cancelLoop]);

  const resetRun = useCallback(() => {
    cancelLoop();
    brokeRef.current = false;
    contactDoneRef.current = false;
    stressLastRef.current = 0;
    fragmentsRef.current = [];
    particlesRef.current = [];
    setProgress(0);
    setRetractProgress(0);
    setDescend(0);
    setPhase('ready');
    setPeakMPa(0);
    setGraph([]);
  }, [cancelLoop]);

  const startCrush = useCallback(() => {
    if (showMenu || phase !== 'ready' || runningRef.current) return;
    unlockAudio();
    cancelLoop();
    brokeRef.current = false;
    contactDoneRef.current = false;
    stressLastRef.current = 0;
    fragmentsRef.current = [];
    particlesRef.current = [];
    setProgress(0);
    setRetractProgress(0);
    setDescend(0);
    setPhase('descending');
    setPeakMPa(0);
    setGraph([]);
    runningRef.current = true;
    const canvasH = Math.max(340, canvasRef.current?.getBoundingClientRect().height || 0);
    const geom = stageGeometry(canvasH, dimsRef.current.h);
    const descendMs = descendDurationMs(geom.objTop - geom.raisedBottom);
    const cfgNow = cfgRef.current;
    const crushMs = cfgNow.crushDurationSec * 1000;
    let retractMs = 1200;
    let retractAt: number | null = null;
    startRef.current = performance.now();
    playSound('hydraulicMotor');
    let lastMotorSound = startRef.current;
    let lastT = performance.now();
    let lastStress = 0;

    const loop = (now: number) => {
      if (!document.contains(canvasRef.current)) return;
      // Audio-only repetition: the press motor remains audible during the existing run.
      if (now - lastMotorSound >= 720) {
        playSound('hydraulicMotor');
        lastMotorSound = now;
      }
      const dt = Math.min(50, Math.max(0, now - lastT));
      lastT = now;
      stepParticles(particlesRef.current, dt / 1000);
      stepFragments(fragmentsRef.current, dt / 1000, 4000);
      const elapsed = now - startRef.current;

      // Descending: plate moves from raisedBottom to objTop with smooth easing.
      // Contact happens when the plate bottom reaches the object top (descendT = 1).
      if (elapsed < descendMs) {
        setPhase('descending');
        setDescend(smoothstep(elapsed / descendMs));
        setProgress(0);
        setPeakMPa(0);
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      // Contact: the plate bottom has reached the object top. Pressure recording starts now.
      if (!contactDoneRef.current) {
        contactDoneRef.current = true;
        playSound('pressContact');
        particlesRef.current.push(...spawnParticles(cfgNow, 8));
      }
      const crushElapsed = elapsed - descendMs;

      if (crushElapsed < crushMs) {
        const p = clamp01(crushElapsed / crushMs);
        const pr = pressureAt(cfgNow, p);
        setPhase('crushing');
        setProgress(p);
        setPeakMPa(pr.peak);
        setGraph((prev) => {
          const next = prev.length >= MAX_SAMPLES ? prev.slice(prev.length - MAX_SAMPLES + 1) : prev;
          return [...next, pr.current];
        });
        if (cfgNow.stressSoundName && now - lastStress > 650) {
          lastStress = now;
          stressLastRef.current = now;
          playSound(cfgNow.stressSoundName);
        }
        if (!brokeRef.current && p >= cfgNow.breakingThreshold && cfgNow.breakingThreshold < 1) {
          brokeRef.current = true;
          fragmentsRef.current.push(...spawnFragments(cfgNow, fragCount(cfgNow)));
          particlesRef.current.push(...spawnParticles(cfgNow, 22));
          playSound(breakSound(cfgNow));
          if (GLASS_LIKE.has(cfgNow.behaviour)) {
            window.setTimeout(() => playSound('glassBreak'), 90);
          }
        }
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      if (crushElapsed < crushMs + HOLD_MS) {
        setPhase('holding');
        setProgress(1);
        const pr = pressureAt(cfgNow, 1);
        setPeakMPa(pr.peak);
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      if (retractAt === null) {
        retractAt = elapsed;
        retractMs = retractDurationMs(geom.objTop - geom.raisedBottom);
      }
      const retractElapsed = elapsed - retractAt;
      if (retractElapsed < retractMs) {
        setPhase('retracting');
        setRetractProgress(smoothstep(retractElapsed / retractMs));
        rafRef.current = requestAnimationFrame(loop);
        return;
      }

      setRetractProgress(1);
      setPhase('done');
      rafRef.current = null;
      runningRef.current = false;
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [cancelLoop, cfg, phase, showMenu]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setMutedState(next);
  };

  const selectObject = (id: ObjectType) => {
    cancelLoop();
    resetRun();
    setSelected(id);
  };

  // ---- Canvas drawing -------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(280, rect.width);
    const H = Math.max(340, rect.height);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const floorY = H * 0.84;
    const cx = W / 2;
    const def = deformation;
    const objH = Math.max(6, dims.h * def.heightRatio);
    const objW = dims.w * def.widthRatio;
    const objTop = floorY - objH;
    const contactGeom = stageGeometry(H, dims.h);
    const contactPlateBottom = objTop;
    const topPlateBottom = contactGeom.raisedBottom;

    let plateBottom = topPlateBottom;
    if (phase === 'descending') {
      // descend is already smoothstep-eased in the loop; plate moves raised -> object top.
      plateBottom = lerp(topPlateBottom, contactGeom.objTop, clamp01(descend));
    } else if (phase === 'crushing' || phase === 'holding') {
      plateBottom = contactPlateBottom;
    } else if (phase === 'retracting') {
      plateBottom = lerp(contactPlateBottom, topPlateBottom, retractProgress);
    } else if (phase === 'done') {
      plateBottom = topPlateBottom;
    }

    // Background: dark industrial room with light pool
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#171c26');
    bg.addColorStop(0.7, '#0d1119');
    bg.addColorStop(1, '#07090e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(cx, floorY - 60, 10, cx, floorY - 60, W * 0.55);
    glow.addColorStop(0, 'rgba(255,214,140,0.16)');
    glow.addColorStop(1, 'rgba(255,214,140,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Floor
    ctx.fillStyle = '#11151d';
    ctx.fillRect(0, floorY, W, H - floorY);
    ctx.fillStyle = '#2a3140';
    ctx.fillRect(0, floorY, W, 4);

    // Press frame columns
    const frameW = Math.min(W * 0.78, 430);
    const left = cx - frameW / 2;
    const right = cx + frameW / 2;
    const topY = H * 0.06;
    const metal = (x0: number, x1: number, y0: number, y1: number) => {
      const g = ctx.createLinearGradient(x0, 0, x1, 0);
      g.addColorStop(0, '#39424f');
      g.addColorStop(0.5, '#6b7686');
      g.addColorStop(1, '#2c333f');
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    };
    metal(left, left + 22, topY, floorY);
    metal(right - 22, right, topY, floorY);
    metal(left - 8, right + 8, topY, topY + 30); // top beam

    // Hydraulic cylinder (centre top) + piston rod down to plate
    const cylW = 64;
    const cylTop = topY + 30;
    const cylBottom = topY + 96;
    metal(cx - cylW / 2, cx + cylW / 2, cylTop, cylBottom);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(cx - cylW / 2, cylBottom - 10, cylW, 6); // warning band
    const plateH = 26;
    const plateTop = plateBottom - plateH;
    ctx.fillStyle = '#9aa5b5';
    ctx.fillRect(cx - 9, cylBottom, 18, Math.max(0, plateTop - cylBottom));
    ctx.fillStyle = '#d7dde6';
    ctx.fillRect(cx - 9, cylBottom, 6, Math.max(0, plateTop - cylBottom));

    // Pressing plate with hazard stripes on its front edge
    const plateW = Math.min(frameW * 0.72, 300);
    metal(cx - plateW / 2, cx + plateW / 2, plateTop, plateBottom);
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - plateW / 2, plateBottom - 8, plateW, 8);
    ctx.clip();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(cx - plateW / 2, plateBottom - 8, plateW, 8);
    ctx.fillStyle = '#111827';
    for (let x = cx - plateW / 2 - 10; x < cx + plateW / 2; x += 18) {
      ctx.beginPath();
      ctx.moveTo(x, plateBottom);
      ctx.lineTo(x + 9, plateBottom - 8);
      ctx.lineTo(x + 18, plateBottom - 8);
      ctx.lineTo(x + 9, plateBottom);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Platform / bolster under object
    ctx.fillStyle = '#454f5f';
    roundRect(ctx, cx - plateW / 2 - 14, floorY, plateW + 28, 16, 4);
    ctx.fill();
    ctx.fillStyle = '#5b6678';
    ctx.fillRect(cx - plateW / 2 - 14, floorY, plateW + 28, 4);

    // Object shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(cx, floorY + 3, objW * 0.55, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    drawObject(ctx, cx, floorY, dims.w, dims.h, def, cfg);

    // Fragments (relative coords around object centre-bottom area)
    const fragOriginX = cx;
    const fragOriginY = floorY - dims.h / 2;
    for (const f of fragmentsRef.current) {
      ctx.save();
      ctx.translate(fragOriginX + f.x, fragOriginY + f.y);
      ctx.rotate(f.rotation);
      ctx.fillStyle = f.color;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(-f.size / 2, f.size / 3);
      ctx.lineTo(f.size / 2, -f.size / 4);
      ctx.lineTo(f.size / 5, f.size / 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    // Particles
    for (const p of particlesRef.current) {
      if (p.alpha <= 0) continue;
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(fragOriginX + p.x, fragOriginY + p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  });

  const finalDef = computeDeformation(cfg, 1, cfg.behaviour === 'elastic-rebound' || cfg.behaviour === 'sponge-recover' ? 1 : 0);

  return (
    <div className="flex min-w-0 flex-col overflow-hidden" style={{ height: 'calc(100dvh - 112px)', minHeight: 560, background: '#0a0e1a' }}>
      <div className="flex shrink-0 items-center justify-between px-3 py-2" style={{ background: 'rgba(10,14,26,0.85)' }}>
        <button onClick={() => { cancelLoop(); onExit(); }} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-200 active:scale-95" aria-label="Back to games">
          ← Games
        </button>
        <h1 className="text-lg font-black tracking-wide text-white">CRUSH MASTER</h1>
        <button onClick={toggleMute} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-bold text-white active:scale-95" aria-label="Toggle sound">
          {muted ? '🔇 Off' : '🔊 On'}
        </button>
      </div>

      {/* Industrial pressure meter (DOM, works on mobile + desktop) */}
      <div
        data-testid="pressure-meter"
        data-pressure-mpa={shownPressure.toFixed(1)}
        data-peak-mpa={shownPeak.toFixed(1)}
        data-recording={phase === 'crushing' || phase === 'holding' ? 'true' : 'false'}
        className="mx-3 mt-2 flex shrink-0 items-stretch gap-3 rounded-2xl border border-slate-700/70 px-3 py-2 shadow-card"
        style={{ background: 'linear-gradient(180deg,#141a26,#0a0e16)', color: '#e2e8f0' }}
      >
        <div className="min-w-[120px]">
          <div className="text-[11px] font-bold tracking-[0.2em] text-amber-300">LIVE PRESSURE</div>
          <div className="font-mono text-2xl font-black text-cyan-200" data-testid="pressure-current">{fmt(shownPressure)} <span className="text-sm text-slate-400">MPa</span></div>
          <div className="font-mono text-xs text-slate-300" data-testid="pressure-peak">PEAK: {fmt(shownPeak)} MPa</div>
          <div className="text-[10px] text-slate-500">Simulated estimate</div>
        </div>
        <div className="relative min-w-0 flex-1">
          <canvas
            ref={(el) => {
              if (!el) return;
              const dpr = window.devicePixelRatio || 1;
              const r = el.getBoundingClientRect();
              const w = Math.max(80, r.width);
              const h = Math.max(46, r.height);
              el.width = Math.round(w * dpr);
              el.height = Math.round(h * dpr);
              const c = el.getContext('2d');
              if (!c) return;
              c.setTransform(dpr, 0, 0, dpr, 0, 0);
              const scaleMax = Math.max(30, cfg.maxPressureMPa * 1.25);
              drawPressureGraph(c, 0, 0, w, h, graph.length ? graph : [0], scaleMax, shownPeak);
            }}
            className="h-[56px] w-full rounded-md"
            aria-label="Live pressure graph"
          />
          <div className="pointer-events-none absolute bottom-0 right-0 text-[10px] text-slate-500">MPa</div>
        </div>
        <div className="hidden sm:flex w-[64px] shrink-0 items-center justify-center">
          <svg viewBox="0 0 64 64" className="h-14 w-14" aria-hidden="true">
            <circle cx="32" cy="32" r="29" fill="#0f172a" stroke="#475569" strokeWidth="2" />
            <circle cx="32" cy="32" r="24" fill="none" stroke="#334155" strokeWidth="1" />
            {Array.from({ length: 9 }).map((_, i) => {
              const a = (-225 + i * 28.125) * (Math.PI / 180);
              const x1 = 32 + 20 * Math.cos(a);
              const y1 = 32 + 20 * Math.sin(a);
              const x2 = 32 + 24 * Math.cos(a);
              const y2 = 32 + 24 * Math.sin(a);
              return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#94a3b8" strokeWidth="1.5" />;
            })}
            {(() => {
              const frac = Math.min(1, shownPressure / Math.max(10, shownPeak || cfg.maxPressureMPa * 1.2));
              const ang = (-225 + frac * 225) * (Math.PI / 180);
              const nx = 32 + 20 * Math.cos(ang);
              const ny = 32 + 20 * Math.sin(ang);
              return <line x1="32" y1="32" x2={nx} y2={ny} stroke={frac > 0.85 ? '#f87171' : '#fbbf24'} strokeWidth="2.5" strokeLinecap="round" />;
            })()}
            <circle cx="32" cy="32" r="3" fill="#e2e8f0" />
          </svg>
        </div>
      </div>

      <div
        data-testid="press-stage"
        data-phase={phase}
        data-progress={progress.toFixed(3)}
        data-height-ratio={deformation.heightRatio.toFixed(3)}
        data-width-ratio={deformation.widthRatio.toFixed(3)}
        data-shattered={String(deformation.shattered)}
        data-split={deformation.splitApart.toFixed(3)}
        data-pressure-mpa={shownPressure.toFixed(1)}
        data-peak-mpa={shownPeak.toFixed(1)}
        data-descend-ms={String(descendDurationMs(stageGeometry(Math.max(340, canvasRef.current?.getBoundingClientRect().height || 340), dims.h).objTop - stageGeometry(Math.max(340, canvasRef.current?.getBoundingClientRect().height || 340), dims.h).raisedBottom))}
        className="relative min-h-[400px] w-full flex-1 overflow-hidden"
        onPointerDown={(e) => {
          const target = e.target as HTMLElement;
          const ignoreTags = ['BUTTON', 'A', 'INPUT', 'SELECT'];
          if (phase === 'ready' && !showMenu && !ignoreTags.includes(target.tagName)) startCrush();
        }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" style={{ touchAction: 'none' }} aria-label="Hydraulic press" />

        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-xs font-semibold text-slate-200">
          {cfg.displayName} · {cfg.materialShort}
        </div>

        {showMenu && (
          <div className="absolute inset-0 z-10 overflow-y-auto bg-slate-950/85 p-3" role="dialog" aria-label="Select object">
            <div className="mx-auto max-w-md">
              <h2 className="mb-1 text-center text-xl font-black text-white">Choose an object</h2>
              <p className="mb-3 text-center text-sm text-slate-400">Pick what the press will crush.</p>
              <div className="space-y-2">
                {OBJECT_ORDER.map((id) => {
                  const o = OBJECT_CONFIGS[id];
                  const active = id === selected;
                  return (
                    <button
                      key={id}
                      onClick={() => selectObject(id)}
                      aria-pressed={active}
                      className={`w-full rounded-2xl p-3 text-left transition ${active ? 'bg-cyan-500/25 ring-2 ring-cyan-300' : 'bg-panel active:scale-[0.99]'}`}
                    >
                      <span className="flex items-center justify-between">
                        <span className="font-bold text-white">{o.displayName}{active ? ' ✓' : ''}</span>
                        <span className="text-xs text-slate-400">{o.crushDurationSec}s crush</span>
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-400">{o.materialShort} — {o.behaviourDescription}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-3 text-center text-sm font-semibold text-cyan-200">Selected: {cfg.displayName}</p>
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => setShowMenu(false)}
                  className="flex-1 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 py-3 text-base font-black text-slate-950 active:scale-[0.98]"
                >
                  ▶ Play
                </button>
                <button onClick={() => setShowMenu(false)} className="rounded-2xl bg-panel px-4 py-3 text-sm font-bold text-slate-200 active:scale-95">
                  Hide menu
                </button>
              </div>
            </div>
          </div>
        )}

        {phase === 'done' && !showMenu && (
          <div className="absolute inset-x-3 bottom-10 z-10 mx-auto max-w-md rounded-3xl bg-slate-950/90 p-4 text-center shadow-card ring-1 ring-white/10" role="status">
            <div className="text-lg font-black text-amber-300">CRUSHED</div>
            <div className="mt-1 text-2xl font-black text-white">{cfg.displayName}</div>
            <p className="mt-1 text-sm text-slate-300">
              Final pressure: {deformation.pressureMPa.toFixed(1)} MPa · Peak: {shownPeak.toFixed(1)} MPa
            </p>
            <p className="mt-1 text-sm text-slate-300">
              Crushing time: {cfg.crushDurationSec} seconds
            </p>
            <p className="text-sm text-slate-400">
              Final height {Math.round(finalDef.heightRatio * 100)}% · Final width {Math.round(finalDef.widthRatio * 100)}%
              {cfg.behaviour === 'shatter' ? ' · Shattered into fragments' : ''}
              {cfg.behaviour === 'crack-split' ? ' · Snapped apart' : ''}
              {cfg.behaviour === 'elastic-rebound' ? ' · Sprang back partway' : ''}
            </p>
            <p className="text-sm text-slate-300">Final condition: {cfg.finalCondition}</p>
            <div className="mt-3 flex gap-2">
              <button onClick={() => { resetRun(); }} className="flex-1 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-600 py-2.5 font-black text-slate-950 active:scale-[0.98]">
                Crush Again
              </button>
              <button onClick={() => { resetRun(); setShowMenu(true); }} className="flex-1 rounded-2xl bg-panel py-2.5 font-bold text-white active:scale-[0.98]">
                Change Object
              </button>
            </div>
          </div>
        )}

        {!showMenu && phase === 'ready' && (
          <button
            onClick={() => setShowMenu(true)}
            className="absolute right-3 top-3 rounded-xl bg-panel px-3 py-1.5 text-xs font-bold text-slate-200 active:scale-95"
          >
            Objects
          </button>
        )}
      </div>
    </div>
  );
}

function drawObject(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  origW: number,
  origH: number,
  def: ReturnType<typeof computeDeformation>,
  cfg: ObjectConfig,
) {
  const w = origW * def.widthRatio;
  const h = Math.max(5, origH * def.heightRatio);
  const top = floorY - h;
  const left = cx - w / 2;

  if (cfg.behaviour === 'shatter' && def.shattered) {
    // Only a low pile of glass remains; fragments are drawn by caller.
    ctx.fillStyle = 'rgba(165,243,252,0.55)';
    ctx.beginPath();
    ctx.ellipse(cx, floorY - 4, w * 0.5, Math.max(4, h), 0, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  const body = () => {
    const g = ctx.createLinearGradient(left, top, left + w, top);
    g.addColorStop(0, cfg.color);
    g.addColorStop(0.5, cfg.accentColor);
    g.addColorStop(1, cfg.color);
    ctx.fillStyle = g;
  };
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';

  switch (cfg.behaviour) {
    case 'squash-spread': {
      // Slime blob: bulging sides, highlight bubble
      body();
      ctx.beginPath();
      ctx.moveTo(left, floorY);
      ctx.bezierCurveTo(left - w * 0.08 * def.bulge, top + h * 0.4, left + w * 0.15, top, cx, top);
      ctx.bezierCurveTo(left + w * 0.85, top, left + w + w * 0.08 * def.bulge, top + h * 0.4, left + w, floorY);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.arc(left + w * 0.35, top + h * 0.35, Math.max(2, w * 0.07), 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'elastic-rebound': {
      // Keep the existing ellipse/deformation geometry; add material-specific surface detail.
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, top + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      ctx.clip();

      const ballGradient = ctx.createRadialGradient(
        cx - w * 0.22, top + h * 0.22, Math.max(2, w * 0.025),
        cx, top + h * 0.52, Math.max(w, h) * 0.72,
      );
      if (cfg.id === 'basketball') {
        ballGradient.addColorStop(0, '#ffad45');
        ballGradient.addColorStop(0.48, '#e8751b');
        ballGradient.addColorStop(1, '#8e3510');
      } else if (cfg.id === 'tennisBall') {
        ballGradient.addColorStop(0, '#eaff83');
        ballGradient.addColorStop(0.55, '#b6d934');
        ballGradient.addColorStop(1, '#627f19');
      } else {
        ballGradient.addColorStop(0, cfg.accentColor);
        ballGradient.addColorStop(0.6, cfg.color);
        ballGradient.addColorStop(1, '#451b1b');
      }
      ctx.fillStyle = ballGradient;
      ctx.fillRect(left, top, w, h);

      if (cfg.id === 'basketball') {
        // Fine pebble grain, placed deterministically so it does not shimmer between frames.
        for (let row = 0; row < 13; row++) {
          for (let col = 0; col < 15; col++) {
            const px = left + w * (0.045 + col * 0.065) + (row % 2) * 2;
            const py = top + h * (0.045 + row * 0.075);
            const radius = 0.65 + ((row * 7 + col * 3) % 3) * 0.22;
            ctx.fillStyle = (row + col) % 2 ? 'rgba(83,34,12,0.22)' : 'rgba(255,190,104,0.20)';
            ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2); ctx.fill();
          }
        }
        // The familiar recessed black channels, curved over the spherical surface.
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#24170f';
        ctx.lineWidth = Math.max(3.5, w * 0.026);
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.49, top + h * 0.50);
        ctx.bezierCurveTo(cx - w * 0.18, top + h * 0.35, cx + w * 0.18, top + h * 0.65, cx + w * 0.49, top + h * 0.50);
        ctx.moveTo(cx, top + h * 0.01);
        ctx.bezierCurveTo(cx - w * 0.22, top + h * 0.27, cx - w * 0.22, top + h * 0.73, cx, top + h * 0.99);
        ctx.moveTo(cx, top + h * 0.01);
        ctx.bezierCurveTo(cx + w * 0.22, top + h * 0.27, cx + w * 0.22, top + h * 0.73, cx, top + h * 0.99);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,190,120,0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (cfg.id === 'tennisBall') {
        // Felt nap: fine short fibers with restrained light/dark variation.
        for (let row = 0; row < 17; row++) {
          for (let col = 0; col < 19; col++) {
            const px = left + w * (0.025 + col * 0.052) + (row % 2) * 1.2;
            const py = top + h * (0.025 + row * 0.058);
            const shade = (row * 11 + col * 5) % 4;
            ctx.strokeStyle = shade === 0 ? 'rgba(255,255,210,0.30)' : 'rgba(69,91,20,0.16)';
            ctx.lineWidth = 0.65;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + 1.1, py - 1.5);
            ctx.stroke();
          }
        }
        // Two curved white felt seams, with a soft dark edge for depth.
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(45,59,16,0.5)';
        ctx.lineWidth = Math.max(5, w * 0.052);
        ctx.beginPath();
        ctx.moveTo(left + w * 0.08, top + h * 0.12);
        ctx.bezierCurveTo(left + w * 0.77, top + h * 0.18, left + w * 0.20, top + h * 0.82, left + w * 0.92, top + h * 0.88);
        ctx.moveTo(left + w * 0.92, top + h * 0.12);
        ctx.bezierCurveTo(left + w * 0.23, top + h * 0.18, left + w * 0.80, top + h * 0.82, left + w * 0.08, top + h * 0.88);
        ctx.stroke();
        ctx.strokeStyle = '#f7f6df';
        ctx.lineWidth = Math.max(3, w * 0.035);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.30)';
        ctx.beginPath(); ctx.ellipse(left + w * 0.31, top + h * 0.28, w * 0.12, h * 0.08, -0.5, 0, Math.PI * 2); ctx.fill();
      }

      // Soft specular reflection over the curved surface.
      const sheen = ctx.createLinearGradient(left, top, left + w, top + h);
      sheen.addColorStop(0, 'rgba(255,255,255,0.22)');
      sheen.addColorStop(0.42, 'rgba(255,255,255,0.02)');
      sheen.addColorStop(1, 'rgba(0,0,0,0.24)');
      ctx.fillStyle = sheen;
      ctx.fillRect(left, top, w, h);
      ctx.restore();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(0,0,0,0.48)';
      ctx.beginPath(); ctx.ellipse(cx, top + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.stroke();
      break;
    }
    case 'buckle-dent': {
      // Bottle: shoulder + neck on top, dents grow with progress.
      body();
      const neckW = Math.min(22, w * 0.4);
      ctx.fillRect(cx - neckW / 2, Math.max(top, top - 14 * (1 - def.dentAmount)), neckW, Math.max(4, h * 0.22));
      ctx.fillRect(left, top + h * 0.12, w, h * 0.88);
      ctx.strokeRect(left, top + h * 0.12, w, h * 0.88);
      ctx.fillStyle = 'rgba(12,74,110,0.55)';
      for (let i = 0; i < 3; i++) {
        const dy = top + h * (0.3 + i * 0.22);
        ctx.beginPath();
        ctx.ellipse(left + w * (0.25 + i * 0.22), dy, w * 0.13 * def.dentAmount + 1, h * 0.07 * def.dentAmount + 1, 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'crease-flatten': {
      if (cfg.id === 'sodaCan') {
        // Printed aluminium can: rounded cylindrical wall, rolled rims and a real pull tab.
        const radius = Math.min(10, Math.max(3, w * 0.14));
        const shell = ctx.createLinearGradient(left, 0, left + w, 0);
        shell.addColorStop(0, '#53616b');
        shell.addColorStop(0.10, '#c7d0d5');
        shell.addColorStop(0.28, '#f4f6f7');
        shell.addColorStop(0.52, '#aeb9c0');
        shell.addColorStop(0.78, '#f1f4f5');
        shell.addColorStop(0.94, '#87949d');
        shell.addColorStop(1, '#45515b');
        roundRect(ctx, left, top, w, h, radius);
        ctx.fillStyle = shell;
        ctx.fill();
        ctx.save();
        roundRect(ctx, left + 1, top + 1, Math.max(1, w - 2), Math.max(1, h - 2), radius);
        ctx.clip();

        // Red printed wrap label, leaving the aluminium shoulder and base visible.
        const labelTop = top + h * 0.17;
        const labelBottom = top + h * 0.86;
        const label = ctx.createLinearGradient(left, labelTop, left + w, labelTop);
        label.addColorStop(0, '#741b20');
        label.addColorStop(0.22, '#d52c35');
        label.addColorStop(0.5, '#f0444c');
        label.addColorStop(0.82, '#c51f2b');
        label.addColorStop(1, '#68171d');
        ctx.fillStyle = label;
        ctx.fillRect(left, labelTop, w, Math.max(1, labelBottom - labelTop));

        // Fine printed bands and a subtle vertical aluminium reflection.
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(left + w * 0.13, labelTop, Math.max(1, w * 0.035), labelBottom - labelTop);
        ctx.fillStyle = 'rgba(50,0,0,0.18)';
        ctx.fillRect(left + w * 0.84, labelTop, Math.max(1, w * 0.035), labelBottom - labelTop);
        ctx.strokeStyle = 'rgba(255,255,255,0.30)';
        ctx.lineWidth = 1;
        for (let i = 0; i < 4; i++) {
          const y = labelTop + (labelBottom - labelTop) * (0.18 + i * 0.19);
          ctx.beginPath(); ctx.moveTo(left + 3, y); ctx.lineTo(left + w - 3, y + (i % 2 ? 1 : -1)); ctx.stroke();
        }
        if (h > 28 && w > 35) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `900 ${Math.max(8, Math.min(15, w * 0.22))}px Arial, sans-serif`;
          ctx.fillStyle = 'rgba(255,255,255,0.94)';
          ctx.shadowColor = 'rgba(40,0,0,0.35)';
          ctx.shadowBlur = 2;
          ctx.fillText('SODA', cx, labelTop + (labelBottom - labelTop) * 0.47, w * 0.82);
          ctx.shadowBlur = 0;
          ctx.font = `700 ${Math.max(4, Math.min(6, w * 0.09))}px Arial, sans-serif`;
          ctx.fillStyle = 'rgba(255,255,255,0.82)';
          ctx.fillText('CLASSIC DRINK', cx, labelTop + (labelBottom - labelTop) * 0.70, w * 0.82);
        }
        ctx.restore();

        // Rolled aluminium top/bottom rims and the recessed lid with pull tab.
        const rimH = Math.max(3, Math.min(7, h * 0.07));
        const rimGrad = ctx.createLinearGradient(0, top, 0, top + rimH);
        rimGrad.addColorStop(0, '#f8fafc'); rimGrad.addColorStop(0.45, '#8b969e'); rimGrad.addColorStop(1, '#e2e8ec');
        ctx.fillStyle = rimGrad;
        ctx.beginPath(); ctx.ellipse(cx, top + rimH * 0.55, w * 0.47, rimH * 0.48, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(40,50,58,0.75)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(cx, top + rimH * 0.55, w * 0.43, rimH * 0.32, 0, 0, Math.PI * 2); ctx.stroke();
        if (h > 34) {
          ctx.fillStyle = '#9ca8af';
          ctx.beginPath(); ctx.ellipse(cx, top + rimH * 0.48, w * 0.13, rimH * 0.23, -0.18, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#5b6871'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.ellipse(cx + w * 0.015, top + rimH * 0.43, w * 0.07, rimH * 0.12, -0.18, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = 'rgba(240,246,250,0.72)';
        ctx.beginPath(); ctx.ellipse(cx, floorY - rimH * 0.45, w * 0.45, rimH * 0.42, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(50,60,68,0.8)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(cx, floorY - rimH * 0.45, w * 0.43, rimH * 0.30, 0, 0, Math.PI * 2); ctx.stroke();

        // Deformation creases remain driven by the existing creaseAmount only.
        if (def.creaseAmount > 0.02) {
          ctx.strokeStyle = `rgba(48,28,25,${0.18 + def.creaseAmount * 0.52})`;
          ctx.lineWidth = 1.4 + def.creaseAmount;
          for (let i = 0; i < 4; i++) {
            const y = top + h * (0.25 + i * 0.13);
            ctx.beginPath();
            ctx.moveTo(left + w * 0.08, y);
            ctx.lineTo(left + w * 0.35, y + (i % 2 ? 3 : -3) * def.creaseAmount);
            ctx.lineTo(left + w * 0.62, y - (i % 2 ? 2 : -2) * def.creaseAmount);
            ctx.lineTo(left + w * 0.92, y + 2 * def.creaseAmount);
            ctx.stroke();
          }
          ctx.strokeStyle = `rgba(255,255,255,${0.18 + def.creaseAmount * 0.28})`;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(left + w * 0.2, top + h * 0.42); ctx.lineTo(left + w * 0.78, top + h * 0.47); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(35,45,52,0.75)';
        ctx.lineWidth = 1.2;
        roundRect(ctx, left, top, w, h, radius); ctx.stroke();
      } else {
        body();
        ctx.fillRect(left, top, w, h);
        ctx.strokeRect(left, top, w, h);
        ctx.strokeStyle = 'rgba(71,85,105,0.8)';
        ctx.lineWidth = 1.5;
        const rows = 3;
        for (let i = 1; i <= rows; i++) {
          const y = top + (h / (rows + 1)) * i;
          ctx.beginPath();
          ctx.moveTo(left, y);
          for (let x = left; x <= left + w; x += w / 6) {
            ctx.lineTo(x + w / 12, y + (i % 2 ? -4 : 4) * def.creaseAmount);
            ctx.lineTo(x + w / 6, y);
          }
          ctx.stroke();
        }
      }
      break;
    }
    case 'crack-split': {
      const drawHalf = (sign: number) => {
        ctx.save();
        ctx.translate(cx + sign * def.splitApart * 16, floorY);
        ctx.rotate(sign * def.splitApart * 0.18);
        const hw = w / 2;
        body();
        ctx.fillRect(sign < 0 ? -hw : 0, -h, hw, h);
        ctx.strokeRect(sign < 0 ? -hw : 0, -h, hw, h);
        ctx.restore();
      };
      if (def.splitApart > 0) { drawHalf(-1); drawHalf(1); }
      else { body(); ctx.fillRect(left, top, w, h); ctx.strokeRect(left, top, w, h); }
      // Wood grain + cracks
      ctx.strokeStyle = 'rgba(69,26,3,0.55)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        const y = top + h * (0.25 + i * 0.25);
        ctx.beginPath(); ctx.moveTo(left + 4, y); ctx.lineTo(left + w - 4, y + 2); ctx.stroke();
      }
      if (def.crackAmount > 0.05) {
        ctx.strokeStyle = `rgba(20,8,2,${0.35 + def.crackAmount * 0.6})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.1, top);
        ctx.lineTo(cx + w * 0.08, top + h * 0.45);
        ctx.lineTo(cx - w * 0.05, floorY);
        ctx.moveTo(cx + w * 0.08, top + h * 0.45);
        ctx.lineTo(cx + w * 0.3, top + h * 0.7);
        ctx.moveTo(cx + w * 0.08, top + h * 0.45);
        ctx.lineTo(cx - w * 0.3, top + h * 0.75);
        ctx.stroke();
      }
      break;
    }
    case 'shatter': {
      // Intact-ish bottle before the threshold, with growing cracks.
      body();
      const neckW = Math.min(20, w * 0.38);
      ctx.fillRect(cx - neckW / 2, top, neckW, h * 0.25);
      ctx.fillRect(left, top + h * 0.18, w, h * 0.82);
      ctx.strokeRect(left, top + h * 0.18, w, h * 0.82);
      if (def.crackAmount > 0.05) {
        ctx.strokeStyle = `rgba(255,255,255,${0.3 + def.crackAmount * 0.6})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx, top + h * 0.2);
        ctx.lineTo(cx - w * 0.3, top + h * 0.55);
        ctx.moveTo(cx, top + h * 0.2);
        ctx.lineTo(cx + w * 0.3, top + h * 0.5);
        ctx.moveTo(cx - w * 0.3, top + h * 0.55);
        ctx.lineTo(cx - w * 0.1, floorY - 2);
        ctx.stroke();
      }
      break;
    }
    case 'slow-compress': {
      body();
      ctx.fillRect(left, top, w, h);
      ctx.strokeRect(left, top, w, h);
      ctx.strokeStyle = 'rgba(226,232,240,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(left + 6, top + 6); ctx.lineTo(left + w - 6, top + 6);
      ctx.stroke();
      break;
    }
    default: {
      // Egg, sponge, chocolate, pencil, mug, marble, concrete, pipe, toy:
      // a rounded body that dents, cracks and (for glass-like) collapses to a pile.
      if (def.shattered) {
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.ellipse(cx, floorY - 4, w * 0.55, Math.max(4, h), 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      body();
      const r = Math.min(14, h / 2, w / 2);
      roundRect(ctx, left, top, w, h, r);
      ctx.fill();
      ctx.stroke();
      if (cfg.behaviour === 'mug-shatter') {
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(left + w + 10, top + h * 0.45, Math.max(6, h * 0.22), -1.2, 1.2);
        ctx.stroke();
      }
      if (cfg.behaviour === 'hollow-pipe') {
        ctx.fillStyle = 'rgba(15,23,42,0.85)';
        ctx.beginPath();
        ctx.ellipse(cx, top + h * 0.18, w * 0.32, Math.max(3, h * 0.1), 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (def.crackAmount > 0.05) {
        ctx.strokeStyle = `rgba(20,8,2,${0.3 + def.crackAmount * 0.6})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.15, top);
        ctx.lineTo(cx + w * 0.05, top + h * 0.5);
        ctx.lineTo(cx - w * 0.08, floorY - 1);
        ctx.moveTo(cx + w * 0.05, top + h * 0.5);
        ctx.lineTo(cx + w * (0.2 + def.splitApart * 0.3), top + h * 0.72);
        ctx.stroke();
      }
      if (def.dentAmount > 0.05) {
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.beginPath();
        ctx.ellipse(cx, top + h * 0.3, w * 0.22 * def.dentAmount, h * 0.14 * def.dentAmount, 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }
}
