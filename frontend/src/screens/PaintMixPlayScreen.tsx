import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { playSound, useAudioScope } from '../audio';
import { formatHex, getColorName, mixColors, parseHex } from '../colorMixing';
import { SectionTitle } from '../components/ui';

export type PaintPhase =
  | 'idle'
  | 'first_selected'
  | 'second_selected'
  | 'pouring_first'
  | 'pouring_second'
  | 'mixing'
  | 'name_merge'
  | 'reveal'
  | 'completed';

type Slot = 1 | 2;
type Paint = { id: string; name: string; hex: string };

/** The studio palette: a curated, organised set of paint colours. */
const PALETTE: readonly Paint[] = [
  { id: 'red', name: 'Red', hex: '#D84315' },
  { id: 'crimson', name: 'Crimson', hex: '#C2185B' },
  { id: 'orange', name: 'Orange', hex: '#FB8C00' },
  { id: 'yellow', name: 'Yellow', hex: '#FDD835' },
  { id: 'golden', name: 'Golden Yellow', hex: '#FBC02D' },
  { id: 'green', name: 'Green', hex: '#43A047' },
  { id: 'lime', name: 'Lime', hex: '#C0CA33' },
  { id: 'teal', name: 'Teal', hex: '#00897B' },
  { id: 'cyan', name: 'Cyan', hex: '#00ACC1' },
  { id: 'blue', name: 'Blue', hex: '#1E88E5' },
  { id: 'navy', name: 'Navy', hex: '#1A237E' },
  { id: 'purple', name: 'Purple', hex: '#8E24AA' },
  { id: 'violet', name: 'Violet', hex: '#7B1FA2' },
  { id: 'pink', name: 'Pink', hex: '#F48FB1' },
  { id: 'magenta', name: 'Magenta', hex: '#D500F9' },
  { id: 'brown', name: 'Brown', hex: '#6D4C41' },
  { id: 'white', name: 'White', hex: '#FFFFFF' },
  { id: 'black', name: 'Black', hex: '#000000' },
  { id: 'grey', name: 'Grey', hex: '#9E9E9E' },
];

/** Full-bleed durations (ms). Each state schedules exactly its successor. */
const DURATIONS: Record<Exclude<PaintPhase, 'idle' | 'completed'>, number> = {
  first_selected: 800,
  second_selected: 800,
  pouring_first: 1500,
  pouring_second: 1500,
  mixing: 8000,
  name_merge: 1400,
  reveal: 2600,
};

const NEXT_PHASE: Record<Exclude<PaintPhase, 'idle' | 'completed'>, PaintPhase> = {
  first_selected: 'second_selected',
  second_selected: 'pouring_first',
  pouring_first: 'pouring_second',
  pouring_second: 'mixing',
  mixing: 'name_merge',
  name_merge: 'reveal',
  reveal: 'completed',
};

/** Stagger between intermediate blend swatches (ms) while stirring. */
const BLEND_STAGE_DELAY = 650;

const PHASE_STATUS: Record<PaintPhase, string> = {
  idle: 'Choose two colours, then mix.',
  first_selected: 'Paint 1 selected, now selecting Paint 2…',
  second_selected: 'Both colours chosen. Ready to mix.',
  pouring_first: 'Pouring Paint 1 into mixer…',
  pouring_second: 'Pouring Paint 2 into mixer…',
  mixing: 'Blending the colours…',
  name_merge: 'Bringing the colour names together…',
  reveal: 'Here is your new colour.',
  completed: 'Mix again, or try a new pair.',
};

const ANIMATING_PHASES: readonly PaintPhase[] = [
  'pouring_first',
  'pouring_second',
  'mixing',
  'name_merge',
  'reveal',
];

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    return false;
  }
}

function isLightHex(hex: string | null): boolean {
  const rgb = hex ? parseHex(hex) : null;
  if (!rgb) return false;
  return (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000 > 160;
}

/**
 * Display-only sRGB interpolation between two paints. Used for the in-between
 * colours the palette shows while stirring; the final colour always comes from
 * mixColors().
 */
function blendHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  return formatHex({
    r: ca.r + (cb.r - ca.r) * t,
    g: ca.g + (cb.g - ca.g) * t,
    b: ca.b + (cb.b - ca.b) * t,
  });
}

/** Conventional names for common mixes in this curated palette. Paint names are
 * approximations: actual pigment mixes vary by paint formulation and ratio. */
function standardMixName(a: string, b: string, fallback: string | null): string {
  const pair = [a, b].sort().join('+');
  const names: Record<string, string> = {
    'blue+red': 'Purple', 'crimson+blue': 'Violet', 'red+yellow': 'Orange',
    'blue+yellow': 'Green', 'pink+red': 'Rose', 'red+white': 'Pink',
    'black+white': 'Grey', 'purple+white': 'Lavender', 'violet+white': 'Lavender',
    'blue+white': 'Sky Blue', 'cyan+white': 'Light Cyan', 'black+red': 'Maroon',
    'green+yellow': 'Chartreuse', 'lime+yellow': 'Yellow-Green',
    'blue+green': 'Teal', 'cyan+green': 'Turquoise', 'green+red': 'Brown',
    'orange+blue': 'Brown', 'brown+white': 'Tan', 'crimson+white': 'Pink',
    'magenta+yellow': 'Orange', 'cyan+yellow': 'Green',
    'pink+white': 'Light Pink', 'magenta+white': 'Light Magenta',
    'pink+purple': 'Mauve', 'pink+violet': 'Mauve', 'purple+red': 'Reddish Purple',
    'purple+yellow': 'Olive Brown', 'violet+yellow': 'Olive Brown',
    'green+white': 'Mint Green', 'lime+white': 'Light Lime',
    'navy+white': 'Blue Grey', 'blue+black': 'Navy', 'cyan+blue': 'Blue',
    'orange+white': 'Peach', 'orange+red': 'Red-Orange', 'golden+red': 'Warm Orange',
    'golden+white': 'Cream', 'brown+yellow': 'Ochre', 'brown+red': 'Rust',
    'brown+black': 'Dark Brown', 'grey+white': 'Light Grey', 'grey+black': 'Dark Grey',
    'teal+white': 'Light Teal', 'teal+blue': 'Blue Teal', 'navy+red': 'Deep Purple',
    'navy+yellow': 'Olive', 'crimson+yellow': 'Warm Orange',
    'crimson+green': 'Muted Brown',
    'magenta+blue': 'Violet', 'magenta+red': 'Magenta-Rose',
    'lime+blue': 'Muted Teal', 'lime+red': 'Muted Orange',
    'golden+blue': 'Muted Green', 'golden+green': 'Olive',
  };
  return names[pair] ?? fallback ?? 'Mixed Colour';
}

export function PaintMixPlayScreen({
  ctx,
  sessionId,
  onExit,
}: {
  ctx: WebAppContext;
  sessionId: string;
  onExit: () => void;
}) {
  useAudioScope();

  const [paint1, setPaint1] = useState<string | null>(null);
  const [paint2, setPaint2] = useState<string | null>(null);
  const [activeSlot, setActiveSlot] = useState<Slot>(1);
  const [phase, setPhase] = useState<PaintPhase>('idle');
  const [runId, setRunId] = useState(0);
  const [mixedColor, setMixedColor] = useState<string | null>(null);
  const [colorName, setColorName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const animating = ANIMATING_PHASES.includes(phase);
  const bothSelected = paint1 !== null && paint2 !== null;
  const showResult = phase === 'reveal' || phase === 'completed';
  const activeColor = activeSlot === 1 ? paint1 : paint2;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Track the OS motion preference without re-rendering the animation loop.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    try {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    } catch {
      // Older Safari only exposes addListener.
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
  }, []);

  // --- animation state machine -------------------------------------------------
  // One effect per phase: each state owns exactly one timer, and React's
  // cleanup cancels it on unmount or when a new run supersedes this one.
  useEffect(() => {
    if (phase === 'idle' || phase === 'completed') return;
    const duration = reducedMotion
      ? Math.min(320, Math.round(DURATIONS[phase] / 4))
      : DURATIONS[phase];
    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      setPhase(NEXT_PHASE[phase]);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [phase, reducedMotion]);

  // Compute the final colour during name_merge, before the reveal begins.
  useEffect(() => {
    if (phase !== 'name_merge') return;
    if (!paint1 || !paint2) return;
    const color = mixColors(paint1, paint2);
    const fallbackName = getColorName(color);
    const firstName = PALETTE.find((p) => p.hex.toLowerCase() === paint1.toLowerCase())?.name.toLowerCase() ?? '';
    const secondName = PALETTE.find((p) => p.hex.toLowerCase() === paint2.toLowerCase())?.name.toLowerCase() ?? '';
    const name = standardMixName(firstName, secondName, fallbackName);
    setMixedColor(color);
    setColorName(name);
  }, [phase, paint1, paint2]);

  // Milestone sounds: one pour per container, two soft stirs, one reveal.

  // useAudioScope() silences anything still ringing when the screen exits.
  useEffect(() => {
    if (!mountedRef.current) return;
    let timer: number | undefined;
    if (phase === 'pouring_first' || phase === 'pouring_second') {
      playSound('paintPour');
    } else if (phase === 'mixing') {
      playSound('paintStir');
      timer = window.setTimeout(() => {
        if (mountedRef.current) playSound('paintStir');
      }, 700);
    } else if (phase === 'reveal') {
      playSound('paintReveal');
      haptic('success');
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [phase]);

  const resetProgress = useCallback(() => {
    setPhase('idle');
    setMixedColor(null);
    setColorName(null);
    setCopied(false);
    setCopyError('');
    setRunId((n) => n + 1);
  }, []);

  const chooseColor = useCallback(
    (hex: string) => {
      if (animating) return;
      // In idle phase: selecting sets the active slot's paint
      // After first selection, automatically activates slot 2
      if (phase === 'idle') {
        if (activeSlot === 1) {
          setPaint1(hex);
          setActiveSlot(2);
          haptic('light');
          playSound('uiTap');
        } else {
          setPaint2(hex);
          haptic('light');
          playSound('uiTap');
        }
      } else if (phase === 'first_selected') {
        // Second color selected, transition to second_selected
        setPaint2(hex);
        haptic('light');
        playSound('uiTap');
      } else {
        // During pouring/mixing: clicking a color resets to that slot
        resetProgress();
        if (activeSlot === 1) setPaint1(hex);
        else setPaint2(hex);
        haptic('light');
        playSound('uiTap');
      }
    },
    [animating, activeSlot, phase, resetProgress],
  );

  const startMix = useCallback(() => {
    if (!paint1 || !paint2) return;
    if (phase === 'completed') {
      // Replay: reset to idle then start pouring
      setPhase('idle');
      setRunId((n) => n + 1);
    }
    if (phase !== 'idle' && phase !== 'second_selected') return;
    setPhase('pouring_first');
    setRunId((n) => n + 1);
    haptic('light');
  }, [paint1, paint2, phase, resetProgress]);

  const resetAll = useCallback(() => {
    setPaint1(null);
    setPaint2(null);
    setActiveSlot(1);
    resetProgress();
  }, [resetProgress]);

  const exitGame = useCallback(() => {
    // Cancel is best-effort and fire-and-forget: leaving must never wait on
    // the network, and a blocked request cannot trap the user in the studio.
    api.cancel(ctx.initData, sessionId).catch(() => { });
    onExit();
  }, [ctx.initData, sessionId, onExit]);

  const copyColourName = useCallback(async () => {
    if (!colorName) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(colorName);
      } else {
        // Older WebViews: a temporary textarea + execCommand is the only
        // available path. Throws are handled below like a clipboard denial.
        const area = document.createElement('textarea');
        area.value = colorName;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand?.('copy') ?? false;
        document.body.removeChild(area);
        if (!ok) throw new Error('copy unsupported');
      }
      if (!mountedRef.current) return;
      setCopyError('');
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 1800);
    } catch {
      if (mountedRef.current) {
        setCopied(false);
        setCopyError('Copy blocked — long-press the name to copy it.');
      }
    }
  }, [colorName]);

  const isMixing = phase === 'mixing' || phase === 'name_merge' || phase === 'reveal' || showResult;

  // The palette paints paint 1 -> paint 2 in steps, then settles on the exact
  // mixColors() result as the top layer.
  const mixStages = useMemo(() => {
    if (!paint1 || !paint2) return [];
    const final = mixColors(paint1, paint2);
    const steps = [0.25, 0.5, 0.75, 1].map((t) => blendHex(paint1, paint2, t));
    return [...steps, final];
  }, [paint1, paint2]);

  const jar1Paint = paint1;
  const jar2Paint = paint2;

  return (
    <div className="pb-2" data-testid="paint-mix-screen">
      <div className="flex items-center justify-between">
        <button
          onClick={exitGame}
          className="rounded-xl bg-navy px-3.5 py-2.5 text-xs font-bold text-slate-300 active:scale-95"
        >
          ← Exit
        </button>
        <span className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
          Relaxing studio
        </span>
      </div>

      <div className="mt-2 text-center">
        <h1 className="text-2xl font-black text-white">Paint Mix</h1>
        <p className="mt-1 text-xs text-slate-400">
          Pick two paints and watch them become something new.
        </p>
      </div>

      {/* --- The studio scene: two glass vessels + central palette --------- */}
      <div
        className="relative mt-3 overflow-hidden rounded-[30px] border border-white/10 shadow-card"
        style={{
          background:
            'radial-gradient(120% 90% at 50% 0%, #26304f 0%, #171e35 48%, #0d1222 100%)',
        }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-24"
          style={{
            background:
              'radial-gradient(60% 110% at 50% -30%, rgba(255,255,255,0.13), transparent 70%)',
          }}
        />
        <svg
          viewBox="0 0 360 292"
          className="block h-auto w-full"
          role="img"
          aria-label={[
            paint1 ? `Paint 1 is ${getColorName(paint1) ?? 'a custom colour'}` : 'Paint 1 is empty',
            paint2 ? `Paint 2 is ${getColorName(paint2) ?? 'a custom colour'}` : 'Paint 2 is empty',
            phase === 'idle' ? 'The palette is empty' : `Mixing: ${PHASE_STATUS[phase]}`,
          ].join('. ')}
        >
          <defs>
            <linearGradient id={`${uid}-glass`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.26" />
              <stop offset="38%" stopColor="#dbeafe" stopOpacity="0.10" />
              <stop offset="72%" stopColor="#ffffff" stopOpacity="0.04" />
              <stop offset="100%" stopColor="#bfdbfe" stopOpacity="0.16" />
            </linearGradient>
            <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.65" />
              <stop offset="45%" stopColor="#ffffff" stopOpacity="0.15" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0.55" />
            </linearGradient>
            <linearGradient id={`${uid}-palette`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
              <stop offset="40%" stopColor="#c7d2fe" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0.18" />
            </linearGradient>
            <linearGradient id={`${uid}-wood`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#8b5e3c" />
              <stop offset="45%" stopColor="#d8a97a" />
              <stop offset="100%" stopColor="#8b5e3c" />
            </linearGradient>
            <radialGradient id={`${uid}-floor`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#000000" stopOpacity="0.42" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>
            <clipPath id={`${uid}-jar-clip-1`}>
              <path d="M50 122 Q50 114 58 114 H88 Q96 114 96 122 V188 Q96 202 82 202 H64 Q50 202 50 188 Z" />
            </clipPath>
            <clipPath id={`${uid}-jar-clip-2`}>
              <path d="M50 122 Q50 114 58 114 H88 Q96 114 96 122 V188 Q96 202 82 202 H64 Q50 202 50 188 Z" />
            </clipPath>
            <clipPath id={`${uid}-palette-clip`}>
              <path d="M146 126 Q146 119 154 119 H204 Q212 119 212 126 V199 Q212 211 201 214 H157 Q146 211 146 199 Z" />
            </clipPath>
          </defs>

          {/* table / floor */}
          <ellipse cx="180" cy="244" rx="150" ry="26" fill={`url(#${uid}-floor)`} />
          <path
            d="M16 226 H344"
            stroke="#ffffff"
            strokeOpacity="0.05"
            strokeWidth="1.5"
            strokeLinecap="round"
          />

          {/* --- central electric-blender vessel --- */}
          <g data-testid="paint-blender">
            {/* transparent blender jar */}
            <path d="M146 126 Q146 119 154 119 H204 Q212 119 212 126 V199 Q212 211 201 214 H157 Q146 211 146 199 Z"
              fill={`url(#${uid}-glass)`} stroke="#cbd5e1" strokeOpacity="0.55" strokeWidth="2" />
            {/* handle */}
            <path d="M212 143 H222 Q232 143 232 154 V179 Q232 190 222 190 H212"
              fill="none" stroke="#cbd5e1" strokeOpacity="0.65" strokeWidth="7" strokeLinecap="round" />
            <g clipPath={`url(#${uid}-palette-clip)`} key={runId}>
              {/* Paint is hidden until the pouring sequence begins. */}
              <g className="paint-layer" style={{ transition: 'opacity 450ms ease-in-out' }}>
                <ellipse cx="166" cy="204" rx="27" ry="20" fill={jar1Paint ?? 'transparent'} style={{ opacity: phase === 'pouring_first' || phase === 'pouring_second' || phase === 'mixing' || showResult ? 1 : 0, transition: 'opacity 450ms ease-in-out' }} />
                <ellipse cx="194" cy="204" rx="27" ry="20" fill={jar2Paint ?? 'transparent'} style={{ opacity: phase === 'pouring_second' || phase === 'mixing' || showResult ? 1 : 0, transition: 'opacity 450ms ease-in-out' }} />
              </g>
              {isMixing && mixStages.map((stage, index) => (
                <ellipse key={`${runId}-${index}`} data-testid={index === mixStages.length - 1 ? 'palette-mixed' : `palette-stage-${index}`}
                  cx="180" cy="202" rx="34" ry="24" fill={stage} className="paint-blend-swatch" style={{ animationDelay: `${index * BLEND_STAGE_DELAY}ms` }} />
              ))}
            </g>
            {/* Lid visibly opens for both pours and closes before blending. */}
            <g data-testid="blender-lid" className={phase === 'pouring_first' || phase === 'pouring_second' ? 'paint-blender-lid paint-blender-lid--open' : 'paint-blender-lid'}>
              <rect x="142" y="112" width="74" height="10" rx="3" fill="#64748b" stroke="#cbd5e1" strokeWidth="1.2" />
              <rect x="166" y="106" width="26" height="7" rx="2" fill="#94a3b8" />
            </g>
            {/* Fixed anchor with a nested blade rotor, so CSS rotation cannot
                override the SVG positioning transform. Spins while mixing/revealing. */}
            <g transform="translate(180 207)">
              <g data-testid="blender-blades" className={phase === 'mixing' ? 'paint-blender-blades' : ''}>
                <circle r="4" fill="#cbd5e1" stroke="#64748b" strokeWidth="1" />
                <path d="M0 -3 L23 -7 Q27 -5 21 1 L2 2 Z M0 3 L-23 7 Q-27 5 -21 -1 L-2 -2 Z" fill="#cbd5e1" stroke="#64748b" strokeWidth="0.6" />
              </g>
            </g>
            {/* motor base */}
            <path d="M151 216 Q151 211 159 211 H201 Q209 211 209 216 L204 239 Q202 244 195 244 H165 Q158 244 156 239 Z" fill="#64748b" stroke="#cbd5e1" strokeOpacity="0.65" strokeWidth="1.5" />
            <path d="M158 220 H202 L199 234 H161 Z" fill="#334155" />
            <circle cx="180" cy="229" r="5" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.2" />
            <circle cx="180" cy="229" r="2" fill="#22d3ee" />
            <path d="M155 216 H205" stroke="#e2e8f0" strokeOpacity="0.55" strokeWidth="2" />
          </g>

          {/* --- pour streams --- */}
          {phase === 'pouring_first' && jar1Paint && (
            <path
              data-testid="pour-stream-1"
              d="M104 132 C126 152 142 166 166 190"
              fill="none"
              stroke={jar1Paint}
              strokeWidth="10"
              strokeLinecap="round"
              className="paint-stream"
            />
          )}
          {phase === 'pouring_second' && jar2Paint && (
            <path
              data-testid="pour-stream-2"
              d="M256 132 C234 152 218 166 194 190"
              fill="none"
              stroke={jar2Paint}
              strokeWidth="10"
              strokeLinecap="round"
              className="paint-stream"
            />
          )}

          {/* --- paint jars --- */}
          <g
            data-testid="paint-jar-1"
            data-color={jar1Paint ?? 'none'}
            style={{
              transformBox: 'fill-box',
              transformOrigin: '50% 92%',
              transform:
                phase === 'pouring_first'
                  ? 'translate(14px, -16px) rotate(32deg)'
                  : 'none',
              transition: reducedMotion
                ? 'transform 200ms ease'
                : 'transform 2000ms cubic-bezier(0.34, 1.3, 0.64, 1)',
            }}
          >
            <JarArt
              uid={uid}
              slot={1}
              color={jar1Paint}
              active={activeSlot === 1}
              empty={!jar1Paint}
            />
          </g>
          <g
            data-testid="paint-jar-2"
            data-color={jar2Paint ?? 'none'}
            style={{
              transformBox: 'fill-box',
              transformOrigin: '50% 92%',
              transform:
                phase === 'pouring_second'
                  ? 'translate(202px, -16px) rotate(-32deg)'
                  : 'translate(216px, 0px)',
              transition: reducedMotion
                ? 'transform 200ms ease'
                : 'transform 2000ms cubic-bezier(0.34, 1.3, 0.64, 1)',
            }}
          >
            <JarArt
              uid={uid}
              slot={2}
              color={jar2Paint}
              active={activeSlot === 2}
              empty={!jar2Paint}
            />
          </g>

          {/* Selected paint names sit directly beneath their jars, then merge toward the blender during mixing. */}
          <g aria-hidden="true">
            <text
              data-testid="paint-label-1"
              x="73"
              y="222"
              textAnchor="middle"
              className={phase === 'name_merge' ? 'paint-label paint-label--merge-1' : 'paint-label'}
              fill="#ffffff"
              fontSize="11"
              fontWeight="700"
            >
              {paint1 ? (PALETTE.find((p) => p.hex.toLowerCase() === paint1.toLowerCase())?.name ?? 'Custom Paint') : ''}
            </text>
            <text
              data-testid="paint-label-2"
              x="289"
              y="222"
              textAnchor="middle"
              className={phase === 'name_merge' ? 'paint-label paint-label--merge-2' : 'paint-label'}
              fill="#ffffff"
              fontSize="11"
              fontWeight="700"
            >
              {paint2 ? (PALETTE.find((p) => p.hex.toLowerCase() === paint2.toLowerCase())?.name ?? 'Custom Paint') : ''}
            </text>
          </g>

          {/* The blender blades are shown in the jar; no stirring stick. */}
        </svg>

        {/* Brief paint splash celebration when the mix is revealed. */}
        {phase === 'reveal' && mixedColor && (
          <div aria-hidden="true" className="paint-splash" style={{ '--splash-color': mixedColor } as React.CSSProperties}>
            <span className="paint-splash-dot paint-splash-dot--one" />
            <span className="paint-splash-dot paint-splash-dot--two" />
            <span className="paint-splash-dot paint-splash-dot--three" />
            <span className="paint-splash-dot paint-splash-dot--four" />
          </div>
        )}

        {/* the mixed colour is named right at the vessel, not in a panel */}
        {showResult && colorName && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center">
            <span
              data-testid="mixed-colour-name"
              className="text-lg font-black tracking-wide text-white drop-shadow"
            >
              {colorName}
            </span>
          </div>
        )}
      </div>

      <p
        className="mt-2 min-h-[18px] text-center text-xs font-semibold text-slate-300"
        role="status"
        aria-live="polite"
      >
        {PHASE_STATUS[phase]}
      </p>

      {/* --- slot selector --- */}
      <div className="mt-2 grid grid-cols-2 gap-2.5">
        {([1, 2] as const).map((slot) => {
          const color = slot === 1 ? paint1 : paint2;
          const active = activeSlot === slot;
          return (
            <button
              key={slot}
              onClick={() => {
                setActiveSlot(slot);
                haptic('light');
                playSound('uiTap');
              }}
              disabled={animating}
              aria-pressed={active}
              aria-label={`Paint ${slot} container${color ? `, ${getColorName(color) ?? 'custom colour'}` : ', empty'}`}
              className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-left transition-all ${active
                ? 'border-neon-cyan/60 bg-cyan-500/10 shadow-glow'
                : 'border-white/10 bg-panel active:scale-[0.98]'
                } ${animating ? 'opacity-60' : ''}`}
            >
              <span
                className="h-7 w-7 flex-none rounded-full border border-white/30"
                style={{
                  background: color ?? 'rgba(255,255,255,0.06)',
                  boxShadow: color ? `0 0 12px ${color}66` : 'none',
                }}
                aria-hidden
              />
              <span className="min-w-0">
                <span className="block text-[10px] font-bold uppercase tracking-widest text-slate-400">
                  Paint {slot}
                </span>
                <span className="block truncate text-xs font-bold text-white">
                  {color ? getColorName(color) ?? color.toUpperCase() : 'Empty'}
                </span>
              </span>
              {active && (
                <span className="ml-auto text-[10px] font-black uppercase text-neon-cyan">
                  Editing
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* --- colour palette --- */}
      <div className="mt-4">
        <SectionTitle>Colours for Paint {activeSlot}</SectionTitle>
        <div
          className={`grid grid-cols-5 gap-2 min-[380px]:grid-cols-6 sm:grid-cols-7 ${animating ? 'opacity-50' : ''}`}
          aria-disabled={animating}
        >
          {PALETTE.map((paint) => {
            const selected = activeColor?.toLowerCase() === paint.hex.toLowerCase();
            return (
              <button
                key={paint.id}
                onClick={() => chooseColor(paint.hex)}
                disabled={animating}
                aria-label={`${paint.name} for Paint ${activeSlot}`}
                aria-pressed={selected}
                title={paint.name}
                className={`relative aspect-square w-full rounded-full border transition-transform duration-150 active:scale-90 ${selected
                  ? 'scale-105 border-white ring-2 ring-neon-cyan ring-offset-2 ring-offset-abyss'
                  : 'border-white/20 hover:scale-105'
                  }`}
                style={{ background: paint.hex }}
              >
                {selected && (
                  <span
                    className={`absolute inset-0 flex items-center justify-center text-sm font-black ${isLightHex(paint.hex) ? 'text-slate-900' : 'text-white'
                      }`}
                    aria-hidden
                  >
                    ✓
                  </span>
                )}
              </button>
            );
          })}
          {/* custom colour */}
          <label
            className={`relative aspect-square w-full cursor-pointer overflow-hidden rounded-full border border-dashed border-white/40 transition-transform duration-150 active:scale-90 ${animating ? 'pointer-events-none opacity-50' : ''
              }`}
            style={{
              background:
                'conic-gradient(#ff5f6d, #ffc371, #f9f871, #6ee7b7, #5eead4, #60a5fa, #a78bfa, #f472b6, #ff5f6d)',
            }}
            title="Custom colour"
          >
            <input
              type="color"
              value={activeColor ?? '#7c4dff'}
              onChange={(e) => chooseColor(e.target.value)}
              disabled={animating}
              aria-label={`Custom colour for Paint ${activeSlot}`}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-black text-white drop-shadow">
              +
            </span>
          </label>
        </div>
      </div>

      {/* --- mix action --- */}
      {!showResult ? (
        <button
          onClick={startMix}
          disabled={!bothSelected || animating}
          aria-label="Mix colours"
          className={`mt-4 w-full rounded-2xl py-3.5 text-sm font-black uppercase tracking-widest transition-all ${bothSelected && !animating
            ? 'bg-gradient-to-r from-neon-purple via-fuchsia-500 to-neon-cyan text-white shadow-glow active:scale-[0.98]'
            : 'cursor-not-allowed bg-navy text-slate-500'
            }`}
        >
          {animating ? 'Mixing…' : 'Mix'}
        </button>
      ) : (
        mixedColor && (
          <div className="mt-4 overflow-hidden rounded-3xl border border-white/10 bg-panel shadow-card animate-pop">
            <div className="flex items-center gap-3 p-3.5">
              <span
                data-testid="mixed-swatch"
                className="h-14 w-14 flex-none rounded-full border border-white/25 shadow-lg"
                style={{ background: mixedColor, boxShadow: `0 6px 22px ${mixedColor}55` }}
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                  Your mixed colour
                </p>
                <h2 className="truncate text-xl font-black text-white">
                  {colorName ?? 'Custom mix'}
                </h2>
              </div>
              <button
                onClick={copyColourName}
                aria-label="Copy colour name"
                className="flex-none rounded-xl bg-navy px-3.5 py-2.5 text-xs font-bold text-slate-200 active:scale-95"
              >
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
            {copyError && (
              <p className="px-3.5 pb-1 text-[11px] text-amber-300" role="alert">
                {copyError}
              </p>
            )}
            <div className="px-3.5 pb-1" aria-live="polite">
              {copied && <span className="text-[11px] font-semibold text-emerald-300">Colour name copied to clipboard.</span>}
            </div>
            <div className="flex gap-2 p-3.5 pt-2">
              <button
                onClick={() => {
                  setPhase('idle');
                  setRunId((n) => n + 1);
                  haptic('light');
                  playSound('uiTap');
                }}
                className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-2.5 text-sm font-bold text-white shadow-glow active:scale-[0.98]"
              >
                Mix again
              </button>
              <button
                onClick={resetAll}
                className="flex-1 rounded-xl bg-navy py-2.5 text-sm font-bold text-slate-300 active:scale-95"
              >
                New colours
              </button>
            </div>
          </div>
        )
      )}

      <p className="mt-3 text-center text-[11px] text-slate-500">
        No score, no timer — just paint. Same colour twice is allowed.
      </p>
    </div>
  );
}

/** One transparent paint vessel. Drawn in the jar's local coordinate space. */
function JarArt({
  uid,
  slot,
  color,
  active,
  empty,
}: {
  uid: string;
  slot: Slot;
  color: string | null;
  active: boolean;
  empty: boolean;
}) {
  const clipId = `${uid}-jar-clip-${slot}`;
  return (
    <g>
      {/* contact shadow */}
      <ellipse cx="73" cy="208" rx="30" ry="6" fill="#000000" opacity="0.35" />
      {/* glass body */}
      <path
        d="M50 122 Q50 114 58 114 H88 Q96 114 96 122 V188 Q96 202 82 202 H64 Q50 202 50 188 Z"
        fill={`url(#${uid}-glass)`}
        stroke={active ? 'rgba(34,211,238,0.75)' : 'rgba(255,255,255,0.38)'}
        strokeWidth={active ? 1.8 : 1.2}
      />
      {/* paint volume */}
      <g clipPath={`url(#${clipId})`}>
        <path
          className="jar-paint"
          d="M49 148 C60 141 69 154 80 148 C87 144 92 146 96 149 V204 H49 Z"
          fill={color ?? 'transparent'}
          style={{ transition: 'fill 400ms ease' }}
        />
        {/* paint surface highlight */}
        {color && (
          <ellipse cx="66" cy="156" rx="11" ry="4" fill="#ffffff" opacity="0.24" />
        )}
        {/* vertical glass sheen */}
        <rect x="59" y="122" width="6" height="72" rx="3" fill="#ffffff" opacity="0.22" />
        <rect x="70" y="122" width="2.5" height="58" rx="1.25" fill="#ffffff" opacity="0.12" />
        {/* right edge reflection */}
        <rect x="87" y="126" width="3" height="64" rx="1.5" fill="#ffffff" opacity="0.16" />
      </g>
      {/* rim + neck */}
      <ellipse
        cx="73"
        cy="116"
        rx="23"
        ry="6"
        fill="none"
        stroke={`url(#${uid}-rim)`}
        strokeWidth="2"
      />
      <path
        d="M50 122 Q73 130 96 122"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.25"
        strokeWidth="1.4"
      />
      {empty && (
        <text
          x="73"
          y="172"
          textAnchor="middle"
          fontSize="16"
          fontWeight="700"
          fill="#ffffff"
          opacity="0.25"
        >
          ?
        </text>
      )}
      {/* slot badge */}
      <g>
        <circle
          cx="73"
          cy="98"
          r="11"
          fill={active ? '#22d3ee' : '#111832'}
          stroke="rgba(255,255,255,0.35)"
          strokeWidth="1"
        />
        <text
          x="73"
          y="102"
          textAnchor="middle"
          fontSize="11"
          fontWeight="800"
          fill={active ? '#06202a' : '#cbd5e1'}
        >
          {slot}
        </text>
      </g>
    </g>
  );
}
