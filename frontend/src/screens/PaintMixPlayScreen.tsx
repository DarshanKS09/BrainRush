import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { WebAppContext } from '../telegram';
import { haptic } from '../telegram';
import { playSound, useAudioScope } from '../audio';
import { getColorName, mixColors, parseHex } from '../colorMixing';
import { SectionTitle } from '../components/ui';

export type PaintPhase =
  | 'idle'
  | 'first_selected'
  | 'second_selected'
  | 'pouring_first'
  | 'pouring_second'
  | 'mixing'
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
  pouring_first: 1600,
  pouring_second: 1600,
  mixing: 2400,
  reveal: 1100,
};

const NEXT_PHASE: Record<Exclude<PaintPhase, 'idle' | 'completed'>, PaintPhase> = {
  first_selected: 'second_selected',
  second_selected: 'pouring_first',
  pouring_first: 'pouring_second',
  pouring_second: 'mixing',
  mixing: 'reveal',
  reveal: 'completed',
};

const PHASE_STATUS: Record<PaintPhase, string> = {
  idle: 'Choose two colours, then mix.',
  first_selected: 'Paint 1 selected, now selecting Paint 2…',
  second_selected: 'Both colours chosen. Ready to mix.',
  pouring_first: 'Pouring Paint 1 into mixer…',
  pouring_second: 'Pouring Paint 2 into mixer…',
  mixing: 'Blending the colours…',
  reveal: 'Here is your new colour.',
  completed: 'Mix again, or try a new pair.',
};

const ANIMATING_PHASES: readonly PaintPhase[] = [
  'pouring_first',
  'pouring_second',
  'mixing',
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

/** Interpolate two hex colours for the live palette label (display only). */
function blendForSwatch(a: string | null, b: string | null): string | null {
  if (a && b) return mixColors(a, b);
  return a ?? b;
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

  // When the phase transitions to 'reveal', compute and display the mixed colour.
  useEffect(() => {
    if (phase !== 'reveal') return;
    if (!paint1 || !paint2) return;
    const color = mixColors(paint1, paint2);
    const name = getColorName(color);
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
    api.cancel(ctx.initData, sessionId).catch(() => {});
    onExit();
  }, [ctx.initData, sessionId, onExit]);

  const copyHex = useCallback(async () => {
    if (!mixedColor) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(mixedColor);
      } else {
        // Older WebViews: a temporary textarea + execCommand is the only
        // available path. Throws are handled below like a clipboard denial.
        const area = document.createElement('textarea');
        area.value = mixedColor;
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
        setCopyError('Copy blocked — long-press the code to copy it.');
      }
    }
  }, [mixedColor]);

  const liveMix = useMemo(() => blendForSwatch(paint1, paint2), [paint1, paint2]);
  const isMixing = phase === 'mixing' || phase === 'reveal' || showResult;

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
              <path d="M126 178 Q112 170 116 158 Q120 148 140 146 H220 Q240 148 244 158 Q248 170 234 178 L228 214 Q225 232 206 236 H154 Q135 232 132 214 Z" />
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

          {/* --- central mixing palette --- */}
          <g>
            <path
              d="M126 178 Q112 170 116 158 Q120 148 140 146 H220 Q240 148 244 158 Q248 170 234 178 L228 214 Q225 232 206 236 H154 Q135 232 132 214 Z"
              fill={`url(#${uid}-palette)`}
              stroke="#ffffff"
              strokeOpacity="0.28"
              strokeWidth="1.4"
            />
            <g clipPath={`url(#${uid}-palette-clip)`} key={runId}>
              {/* two distinct paints, still visible while they pour */}
              <g
                className="paint-layer"
                style={{
                  opacity: jar1Paint ? (isMixing ? 0.22 : 1) : 0,
                  transform: jar1Paint ? 'none' : 'translateY(14px)',
                  transition: 'opacity 1800ms ease-in-out, transform 700ms ease-out',
                }}
              >
                <ellipse cx="156" cy="210" rx="34" ry="22" fill={jar1Paint ?? 'transparent'} />
                <ellipse cx="150" cy="201" rx="18" ry="6" fill="#ffffff" opacity="0.18" />
              </g>
              <g
                className="paint-layer"
                style={{
                  opacity: jar2Paint ? (isMixing ? 0.22 : 1) : 0,
                  transform: jar2Paint ? 'none' : 'translateY(14px)',
                  transition: 'opacity 1800ms ease-in-out, transform 700ms ease-out',
                }}
              >
                <ellipse cx="205" cy="210" rx="34" ry="22" fill={jar2Paint ?? 'transparent'} />
                <ellipse cx="211" cy="201" rx="18" ry="6" fill="#ffffff" opacity="0.18" />
              </g>

              {/* the blended result fades in progressively while stirring */}
              <ellipse
                data-testid="palette-mixed"
                cx="180"
                cy="210"
                rx="66"
                ry="34"
                fill={liveMix ?? 'transparent'}
                className={`paint-blend ${isMixing ? 'is-mixing' : ''}`}
                style={{ transitionDuration: reducedMotion ? '320ms' : '2600ms' }}
              />
              <ellipse
                cx="170"
                cy="197"
                rx="34"
                ry="6.5"
                fill="#ffffff"
                opacity="0.09"
                className={`paint-blend ${isMixing ? 'is-mixing' : ''}`}
                style={{ transitionDuration: reducedMotion ? '320ms' : '2600ms' }}
              />
            </g>

            {/* palette rim highlight + reveal glow */}
            <path
              d="M126 178 Q112 170 116 158 Q120 148 140 146 H220 Q240 148 244 158 Q248 170 234 178"
              fill="none"
              stroke={`url(#${uid}-rim)`}
              strokeWidth="2"
              strokeLinecap="round"
            />
            {showResult && mixedColor && (
              <ellipse
                cx="180"
                cy="196"
                rx="78"
                ry="50"
                fill={mixedColor}
                opacity="0.18"
                className="paint-reveal-glow"
              />
            )}
          </g>

          {/* --- pour streams --- */}
          {phase === 'pouring_first' && jar1Paint && (
            <path
              data-testid="pour-stream-1"
              d="M104 132 C120 150 132 162 150 180"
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
              d="M256 132 C240 150 228 162 210 180"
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
                : 'transform 600ms cubic-bezier(0.34, 1.3, 0.64, 1)',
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
                : 'transform 600ms cubic-bezier(0.34, 1.3, 0.64, 1)',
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

          {/* --- mixing stick: enters, stirs, then leaves --- */}
          {(phase === 'mixing' || phase === 'reveal') && (
            <g
              data-testid="mixing-stick"
              className={phase === 'mixing' ? 'paint-stick paint-stick--stir' : 'paint-stick'}
            >
              <rect
                x="176"
                y="88"
                width="9"
                height="118"
                rx="4.5"
                fill={`url(#${uid}-wood)`}
                stroke="#4b2e1a"
                strokeOpacity="0.55"
                strokeWidth="1"
              />
              <ellipse cx="180.5" cy="92" rx="7" ry="4" fill="#f1d3b3" opacity="0.7" />
              <ellipse cx="180.5" cy="204" rx="6" ry="3" fill="#000000" opacity="0.18" />
            </g>
          )}
        </svg>

        {showResult && mixedColor && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center">
            <span className="rounded-full bg-black/35 px-3 py-1 text-[11px] font-bold text-white/90 backdrop-blur-sm">
              Mixed and ready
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
              className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-left transition-all ${
                active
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
                className={`relative aspect-square w-full rounded-full border transition-transform duration-150 active:scale-90 ${
                  selected
                    ? 'scale-105 border-white ring-2 ring-neon-cyan ring-offset-2 ring-offset-abyss'
                    : 'border-white/20 hover:scale-105'
                }`}
                style={{ background: paint.hex }}
              >
                {selected && (
                  <span
                    className={`absolute inset-0 flex items-center justify-center text-sm font-black ${
                      isLightHex(paint.hex) ? 'text-slate-900' : 'text-white'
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
            className={`relative aspect-square w-full cursor-pointer overflow-hidden rounded-full border border-dashed border-white/40 transition-transform duration-150 active:scale-90 ${
              animating ? 'pointer-events-none opacity-50' : ''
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
          className={`mt-4 w-full rounded-2xl py-3.5 text-sm font-black uppercase tracking-widest transition-all ${
            bothSelected && !animating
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
                <h2 className="truncate text-lg font-black text-white">
                  {colorName ?? 'Custom mix'}
                </h2>
                <p className="font-mono text-sm text-neon-cyan" data-testid="mixed-hex">
                  {mixedColor}
                </p>
              </div>
              <button
                onClick={copyHex}
                aria-label="Copy hex colour code"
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
              {copied && <span className="text-[11px] font-semibold text-emerald-300">Hex copied to clipboard.</span>}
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
