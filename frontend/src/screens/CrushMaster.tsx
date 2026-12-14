import { useCallback, useEffect, useRef, useState } from 'react';
import { playSound, useAudioScope, setMuted, isMuted, unlockAudio } from '../audio';
import { OBJECT_CONFIGS, OBJECT_ORDER, type ObjectType, type ObjectConfig } from '../games/crush-master/crushMaster.types';
import {
  computeDeformation,
  spawnFragments,
  spawnParticles,
  stepFragments,
  stepParticles,
  clamp01,
  lerp,
  type Fragment,
  type Particle,
} from '../games/crush-master/crushAnimations';

type Phase = 'ready' | 'descending' | 'crushing' | 'holding' | 'retracting' | 'done';

const DESCEND_MS = 600;
const HOLD_MS = 400;
const RETRACT_MS = 800;

const DIMS: Record<ObjectType, { w: number; h: number }> = {
  slime: { w: 110, h: 70 },
  rubberBall: { w: 100, h: 100 },
  plasticBottle: { w: 64, h: 140 },
  aluminiumCan: { w: 72, h: 120 },
  woodenBlock: { w: 110, h: 80 },
  glassBottle: { w: 64, h: 140 },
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
  const contactSoundRef = useRef(false);
  const fragmentsRef = useRef<Fragment[]>([]);
  const particlesRef = useRef<Particle[]>([]);

  const [selected, setSelected] = useState<ObjectType>('slime');
  const [showMenu, setShowMenu] = useState(true);
  const [phase, setPhase] = useState<Phase>('ready');
  const [progress, setProgress] = useState(0);
  const [retractProgress, setRetractProgress] = useState(0);
  const [muted, setMutedState] = useState(() => isMuted());

  const cfg: ObjectConfig = OBJECT_CONFIGS[selected];
  const dims = DIMS[selected];
  const deformation = computeDeformation(cfg, progress, phase === 'done' || phase === 'retracting' ? retractProgress : 0);

  const cancelLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => cancelLoop, [cancelLoop]);

  const resetRun = useCallback(() => {
    cancelLoop();
    brokeRef.current = false;
    contactSoundRef.current = false;
    fragmentsRef.current = [];
    particlesRef.current = [];
    setProgress(0);
    setRetractProgress(0);
    setPhase('ready');
  }, [cancelLoop]);

  const startCrush = useCallback(() => {
    if (showMenu || phase !== 'ready') return;
    unlockAudio();
    cancelLoop();
    brokeRef.current = false;
    contactSoundRef.current = false;
    fragmentsRef.current = [];
    particlesRef.current = [];
    setProgress(0);
    setRetractProgress(0);
    setPhase('descending');
    startRef.current = performance.now();
    playSound('hydraulicMotor');

    const crushMs = cfg.crushDurationSec * 1000;
    let lastT = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(50, now - lastT);
      lastT = now;
      stepParticles(particlesRef.current, dt / 1000);

      const elapsed = now - startRef.current;
      const floorApprox = 0; // fragments stepped in draw coords below via ref positions (relative)
      stepFragments(fragmentsRef.current, dt / 1000, 10000 + floorApprox);

      if (elapsed < DESCEND_MS) {
        setPhase('descending');
        rafRef.current = requestAnimationFrame(loop);
        return;
      }
      if (!contactSoundRef.current) {
        contactSoundRef.current = true;
        playSound(cfg.soundName);
        particlesRef.current.push(...spawnParticles(cfg, 14));
      }
      if (elapsed < DESCEND_MS + crushMs) {
        const p = clamp01((elapsed - DESCEND_MS) / crushMs);
        setPhase('crushing');
        setProgress(p);
        if (!brokeRef.current && p >= cfg.breakingThreshold && cfg.behaviour !== 'squash-spread') {
          if (cfg.behaviour === 'shatter' || cfg.behaviour === 'crack-split') {
            brokeRef.current = true;
            fragmentsRef.current.push(...spawnFragments(cfg, cfg.behaviour === 'shatter' ? 26 : 10));
            particlesRef.current.push(...spawnParticles(cfg, 24));
            playSound(cfg.behaviour === 'shatter' ? 'glassBreak' : 'blocked');
          }
        }
        rafRef.current = requestAnimationFrame(loop);
        return;
      }
      if (elapsed < DESCEND_MS + crushMs + HOLD_MS) {
        setPhase('holding');
        setProgress(1);
        rafRef.current = requestAnimationFrame(loop);
        return;
      }
      if (elapsed < DESCEND_MS + crushMs + HOLD_MS + RETRACT_MS) {
        const rp = clamp01((elapsed - DESCEND_MS - crushMs - HOLD_MS) / RETRACT_MS);
        setPhase('retracting');
        setRetractProgress(rp);
        rafRef.current = requestAnimationFrame(loop);
        return;
      }
      setRetractProgress(1);
      setPhase('done');
      rafRef.current = null;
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
    const contactPlateBottom = objTop;
    const travel = Math.max(120, H * 0.32);
    const topPlateBottom = contactPlateBottom - travel;

    let plateBottom = topPlateBottom;
    if (phase === 'descending') {
      const t = clamp01(progress);
      plateBottom = lerp(topPlateBottom, contactPlateBottom, t * t);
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

  const finalDef = computeDeformation(cfg, 1, cfg.behaviour === 'elastic-rebound' ? 1 : 0);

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

      <div
        data-testid="press-stage"
        data-phase={phase}
        data-progress={progress.toFixed(3)}
        data-height-ratio={deformation.heightRatio.toFixed(3)}
        data-width-ratio={deformation.widthRatio.toFixed(3)}
        data-shattered={String(deformation.shattered)}
        data-split={deformation.splitApart.toFixed(3)}
        className="relative min-h-[400px] w-full flex-1 overflow-hidden"
        onPointerDown={(e) => {
          if (phase === 'ready' && !showMenu && (e.target as HTMLElement).tagName !== 'BUTTON') startCrush();
        }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" style={{ touchAction: 'none' }} aria-label="Hydraulic press" />

        {phase === 'ready' && !showMenu && (
          <button
            onClick={startCrush}
            className="absolute left-1/2 top-3 -translate-x-1/2 rounded-2xl bg-amber-500 px-5 py-2.5 text-base font-black tracking-widest text-slate-950 shadow-card active:scale-95"
          >
            TAP TO CRUSH
          </button>
        )}

        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-xs font-semibold text-slate-200">
          {cfg.displayName} · {cfg.material}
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
                      <span className="mt-0.5 block text-xs text-slate-400">{o.material} — {o.behaviourDescription}</span>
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
              Crushing time: {cfg.crushDurationSec} seconds
            </p>
            <p className="text-sm text-slate-400">
              Final height {Math.round(finalDef.heightRatio * 100)}% · Final width {Math.round(finalDef.widthRatio * 100)}%
              {cfg.behaviour === 'shatter' ? ' · Shattered into fragments' : ''}
              {cfg.behaviour === 'crack-split' ? ' · Snapped apart' : ''}
              {cfg.behaviour === 'elastic-rebound' ? ' · Sprang back partway' : ''}
            </p>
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
      body();
      ctx.beginPath();
      ctx.ellipse(cx, top + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath(); ctx.arc(left + w * 0.32, top + h * 0.3, Math.max(2, w * 0.1), 0, Math.PI * 2); ctx.fill();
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
  }
}
