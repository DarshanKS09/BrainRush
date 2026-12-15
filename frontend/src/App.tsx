import { useEffect, useState } from 'react';
import { type WebAppContext, launchStartParam } from './telegram';
import { api, ApiError } from './api';
import { BottomNav, type Tab } from './components/BottomNav';
import { Loading, ErrorNotice } from './components/ui';
import { HomeScreen } from './screens/Home';
import { GamesScreen } from './screens/Games';
import { PlayScreen } from './screens/Play';
import { ColorPlayScreen } from './screens/ColorPlay';
import { ReflexPlayScreen } from './screens/ReflexPlay';
import { PerfectPlayScreen } from './screens/PerfectPlay';
import { MazePlayScreen } from './screens/MazePlay';
import FocusPlayScreen from './screens/FocusPlay';
import { PaintMixPlayScreen } from './screens/PaintMixPlayScreen';
import { EscapeTheRingScreen } from './screens/EscapeRing';
import { CrushMasterScreen } from './screens/CrushMaster';
import { PaintStudioScreen } from './screens/PaintStudio';
import { ScissorSplitScreen } from './screens/ScissorSplit';
import { LeaderboardScreen } from './screens/Leaderboard';
import { ProfileScreen } from './screens/Profile';
import { HistoryScreen } from './screens/History';
import { MatchesScreen } from './screens/Matches';
import { MatchDetailScreen } from './screens/MatchDetail';
import { MatchSetupScreen } from './screens/MatchSetup';

type Route =
  | { name: Exclude<Tab, 'play'> }
  | { name: 'play'; sessionId: string; gameId: string }
  | { name: 'play-match'; matchId: string; sessionId: string; gameId: string }
  | { name: 'matches' }
  | { name: 'match'; matchId: string }
  | { name: 'setup-match' }
  | { name: 'history' };

const PENDING_REFERRAL_KEY = 'brainrush:pendingReferral';

function readPendingReferral(): string | null {
  try {
    const v = window.localStorage?.getItem(PENDING_REFERRAL_KEY);
    return v && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

function writePendingReferral(code: string): void {
  try {
    window.localStorage?.setItem(PENDING_REFERRAL_KEY, code);
  } catch {
    /* private mode: launch param still attempted once */
  }
}

function clearPendingReferral(): void {
  try {
    window.localStorage?.removeItem(PENDING_REFERRAL_KEY);
  } catch {
    /* ignore */
  }
}

export default function App() {
  const [ctx, setCtx] = useState<WebAppContext>({ initData: '', user: null, displayName: 'Guest', isTelegram: false, isDevMock: false, startParam: null });

  // Initialize the WebApp context after the component mounts, after React's dispatcher is set up.
  // The Telegram WebApp SDK may interfere with React's internal state during initialization,
  // so we use useEffect instead of useMemo to ensure hooks are called inside a valid component context.
  useEffect(() => {
    const initialize = async () => {
      const wa = window.Telegram?.WebApp;
      if (!wa) {
        setCtx({ initData: '', user: null, displayName: 'Guest', isTelegram: false, isDevMock: false, startParam: null });
        return;
      }
      try {
        wa.ready();
        wa.expand();
      } catch {
        /* older clients: non-fatal */
      }
      const user = wa.initDataUnsafe?.user ?? null;
      const displayName =
        [user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.username || 'Player';
      const startParam = launchStartParam(wa.initDataUnsafe?.start_param, window.location.search);
      const initData = wa.initData || '';
      setCtx({ initData, user, displayName, isTelegram: true, isDevMock: false, startParam });
      console.debug(
        `[diag] initWebApp: initData present=${initData.length > 0} length=${initData.length} hasUser=${user !== null}`,
      );
    };
    initialize();
  }, []);

  // ctx is set by useState and useEffect
  // No useMemo needed - ctx is the state variable directly
  // The dispatcher is guaranteed set up by the time this runs (useEffect after mount)
  // Remove useMemo to avoid redeclaring the ctx variable


  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [referralNotice, setReferralNotice] = useState<{ kind: 'success' | 'ineligible'; text: string } | null>(null);
  const [matchNotice, setMatchNotice] = useState<string | null>(null);
  // `m-` launch params are match invites, never referral codes (referral alphabet excludes `-`). Match joins happen once per launch and are never persisted, so a completed match can never reopen by accident.
  const startParam = ctx.startParam;
  const matchToken = startParam && startParam.startsWith('m-') ? startParam : null;
  const referralParam = startParam && !startParam.startsWith('m-') ? startParam : null;
  // A referral code pending attribution. Screens that auto-register (dashboard/history via get_verified_identity) must NOT run before the claim settles: registration first would make a genuine newcomer look like an existing user and forfeit both bonuses permanently.
  const [pendingCode] = useState<string | null>(() => referralParam ?? readPendingReferral());
  const [claimDone, setClaimDone] = useState(pendingCode === null);
  const [claimFailed, setClaimFailed] = useState(false);
  const [claimAttempt, setClaimAttempt] = useState(0);
  const [appInitializing, setAppInitializing] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  // Token consumed by match auto-join (set only once an attempt settles). Starts null:
  // matchToken is unknown until ctx arrives via effect, so useState(matchToken===null) would latch true.
  const [consumedMatchToken, setConsumedMatchToken] = useState<string | null>(null);

  // [diag] TEMPORARY: first-launch auth initialization start. initData is auth INPUT sent per request as X-Telegram-Init-Data — length only.
  useEffect(() => {
    console.debug(
      `[diag] App auth init start: initDataLength=${ctx.initData.length} isDevMock=${ctx.isDevMock} pendingReferral=${pendingCode !== null} matchInvite=${matchToken !== null}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (!ctx.initData && !ctx.isDevMock) {
      setAppInitializing(false);
      setInitError("Open this app from Telegram using the Open BrainRush button to play with your account.");
      return;
    }

    const initCheck = setTimeout(() => {
      if (!cancelled && !ctx.initData && !ctx.isDevMock) {
        setInitError("Failed to initialize Telegram WebApp. Please try again.");
        setAppInitializing(false);
      }
    }, 5000);

    return () => {
      cancelled = true;
      clearTimeout(initCheck);
    };
  }, [ctx.initData, ctx.isDevMock]);

  useEffect(() => {
    if (!pendingCode || !ctx.initData || claimDone) return;
    if (referralParam) writePendingReferral(referralParam);
    let cancelled = false;
    api
      .referralClaim(ctx.initData, pendingCode)
      .then((r) => {
        if (cancelled) return;
        // Credited or already-credited: token served its purpose either way.
        clearPendingReferral();
        if (r.credited && !r.already) {
          setReferralNotice({
            kind: 'success',
            text: `🎁 Welcome bonus: +${r.referred_xp} XP! Your friend earned +${r.referrer_xp} XP.`,
          });
        }
        setClaimDone(true);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && (e.status === 409 || e.status === 404)) {
          // Ineligible (existing user, self-referral, repeat) or unknown code: nothing to retry, no private details exposed.
          clearPendingReferral();
          setReferralNotice({
            kind: 'ineligible',
            text:
              e.status === 404
                ? 'This invite link is invalid — no bonus awarded.'
                : 'This invite is not eligible for a bonus (already used or existing account).',
          });
          setClaimDone(true);
        } else {
          // Network/server error: keep the token and stay gated so a retry can still attribute this genuinely new user.
          setClaimFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ctx, pendingCode, claimDone, claimAttempt]);

  // Match invite auto-join (effect hoisted above initData guard; runs once per launch after claim settles, token never persisted).
  useEffect(() => {
    if (!matchToken || !ctx.initData || consumedMatchToken === matchToken || !claimDone) return;
    let cancelled = false;
    api
      .matchJoinByToken(ctx.initData, matchToken)
      .then((v) => {
        if (cancelled) return;
        setConsumedMatchToken(matchToken);
        setRoute({ name: 'match', matchId: v.match_id });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setConsumedMatchToken(matchToken);
        setMatchNotice(
          e instanceof ApiError && e.status === 404
            ? 'That match invite is invalid or expired.'
            : e instanceof Error
              ? e.message
              : 'Could not join the match.',
        );
        setRoute({ name: 'matches' });
      });
    return () => {
      cancelled = true;
    };
  }, [ctx.initData, matchToken, consumedMatchToken, claimDone]);

  if (!ctx.initData && !ctx.isDevMock) {
    return (
      <div className="app-bg min-h-screen text-white">
        <div className="mx-auto max-w-md px-4 pb-24 pt-10">
          <div className="rounded-3xl bg-panel p-6 text-center shadow-card">
            <div className="text-4xl" aria-hidden>
              🎮
            </div>
            <h1 className="mt-2 text-xl font-bold">BrainRush Arcade</h1>
            <p className="mt-2 text-sm text-slate-300">
              Open this app from Telegram using the <b>Open BrainRush</b> button to play with your account.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const tab: Tab =
    route.name === 'play' || route.name === 'play-match' || route.name === 'matches' || route.name === 'match' || route.name === 'setup-match'
      ? 'games'
      : route.name === 'history'
        ? 'profile'
        : route.name;

  // While a referral claim is unsettled, show a splash instead of the app:
  // any screen would auto-register via /api/me and void a newcomer's bonus.
  if (pendingCode && !claimDone) {
    // Show loading/error state during initial app bootstrap
    if (appInitializing) {
      return (
        <div className="app-bg min-h-screen text-white">
          <div className="mx-auto max-w-md px-4 pb-24 pt-10">
            <div className="rounded-3xl bg-panel p-6 text-center shadow-card">
              <div className="text-4xl" aria-hidden>
                🧠
              </div>
              <h1 className="mt-2 text-xl font-bold">BrainRush Arcade</h1>
              {initError ? (
                <ErrorNotice message={initError} onRetry={() => window.location.reload()} />
              ) : (
                <Loading label="Loading your arcade…" />
              )}
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="app-bg min-h-screen text-white">
        <div className="mx-auto max-w-md px-4 pb-24 pt-10">
          <div className="rounded-3xl bg-panel p-6 text-center shadow-card">
            <div className="text-4xl" aria-hidden>
              🎁
            </div>
            <h1 className="mt-2 text-xl font-bold">BrainRush Arcade</h1>
            {claimFailed ? (
              <>
                <p className="mt-2 text-sm text-slate-300" role="alert">
                  Couldn't verify your invite just now. Your bonus is safe — retry to apply it.
                </p>
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={() => {
                      setClaimFailed(false);
                      setClaimAttempt((n) => n + 1);
                    }}
                    className="flex-1 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-2.5 text-sm font-bold text-white shadow-glow active:scale-95"
                  >
                    Retry
                  </button>
                  <button
                    onClick={() => {
                      clearPendingReferral();
                      setClaimDone(true);
                    }}
                    className="flex-1 rounded-xl bg-navy py-2.5 text-sm font-bold text-slate-400 active:scale-95"
                  >
                    Continue without bonus
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-2 text-sm text-slate-300">Applying your invite…</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-bg min-h-screen text-white">
      <div className="mx-auto max-w-md px-4 pb-28 pt-4">
        <div className="mb-3 flex items-center gap-2">
          <span className="text-xl" aria-hidden>
            🧠
          </span>
          <span className="bg-gradient-to-r from-neon-purple to-neon-cyan bg-clip-text text-lg font-bold text-transparent">
            BrainRush
          </span>
          {ctx.isDevMock && (
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
              DEV MOCK
            </span>
          )}
        </div>

        {referralNotice && (
          <div
            className={`mb-3 rounded-2xl border p-3 text-center ${referralNotice.kind === 'success' ? 'border-neon-cyan/30 bg-cyan-500/10' : 'border-amber-400/30 bg-amber-500/10'}`}
            role="status"
          >
            <p className="text-sm font-semibold text-white">{referralNotice.text}</p>
            <button
              onClick={() => setReferralNotice(null)}
              className="mt-1 text-xs font-bold text-slate-400 active:text-slate-200"
            >
              Dismiss
            </button>
          </div>
        )}

        {matchNotice && (
          <div className="mb-3 rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3 text-center" role="status">
            <p className="text-sm font-semibold text-white">{matchNotice}</p>
            <button
              onClick={() => setMatchNotice(null)}
              className="mt-1 text-xs font-bold text-slate-400 active:text-slate-200"
            >
              Dismiss
            </button>
          </div>
        )}

        {route.name === 'home' && (
          <HomeScreen
            ctx={ctx}
            onPlayNow={() => setRoute({ name: 'games' })}
            onResume={(gameId, sessionId) => setRoute({ name: 'play', gameId, sessionId })}
          />
        )}
        {route.name === 'games' && (
          <GamesScreen
            ctx={ctx}
            onStart={(gameId, sessionId) => setRoute({ name: 'play', gameId, sessionId })}
            onSetupMatch={() => setRoute({ name: 'setup-match' })}
          />
        )}
        {route.name === 'setup-match' && (
          <MatchSetupScreen
            ctx={ctx}
            onOpenMatch={(matchId) => setRoute({ name: 'match', matchId })}
            onBack={() => setRoute({ name: 'games' })}
          />
        )}
        {route.name === 'matches' && (
          <MatchesScreen ctx={ctx} onOpen={(matchId) => setRoute({ name: 'match', matchId })} />
        )}
        {route.name === 'match' && (
          <MatchDetailScreen
            ctx={ctx}
            matchId={route.matchId}
            onExit={() => setRoute({ name: 'matches' })}
            onPlay={(gameId, difficulty, mId) => {
              api
                .start(ctx.initData, gameId, difficulty, mId)
                .then((s) => setRoute({ name: 'play-match', matchId: mId, sessionId: s.session_id, gameId }))
                .catch((e: Error) => setMatchNotice(e.message));
            }}
          />
        )}
        {route.name === 'play-match' && route.gameId === 'color_sequence' && (
          <ColorPlayScreen
            ctx={ctx}
            sessionId={route.sessionId}
            matchId={route.matchId}
            onBackToMatch={() => setRoute({ name: 'match', matchId: route.matchId })}
            onExit={() => setRoute({ name: 'match', matchId: route.matchId })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'color_sequence', sessionId })}
          />
        )}
        {route.name === 'play-match' && route.gameId === 'reflex_rush' && (
          <ReflexPlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            matchId={route.matchId}
            onBackToMatch={() => setRoute({ name: 'match', matchId: route.matchId })}
            onExit={() => setRoute({ name: 'match', matchId: route.matchId })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'reflex_rush', sessionId })}
          />
        )}
        {route.name === 'play-match' && route.gameId === 'perfect_second' && (
          <PerfectPlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            matchId={route.matchId}
            onBackToMatch={() => setRoute({ name: 'match', matchId: route.matchId })}
            onExit={() => setRoute({ name: 'match', matchId: route.matchId })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'perfect_second', sessionId })}
          />
        )}
        {route.name === 'play-match' && route.gameId === 'maze_race' && (
          <MazePlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            matchId={route.matchId}
            onBackToMatch={() => setRoute({ name: 'match', matchId: route.matchId })}
            onExit={() => setRoute({ name: 'match', matchId: route.matchId })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'maze_race', sessionId })}
          />
        )}
        {route.name === 'play-match' &&
        route.gameId !== 'color_sequence' &&
        route.gameId !== 'reflex_rush' &&
        route.gameId !== 'perfect_second' &&
        route.gameId !== 'maze_race' &&
        route.gameId !== 'focus_rush' &&
        route.gameId !== 'paint_mix' &&
        route.gameId !== 'escape_the_ring' &&
        (
          <PlayScreen
            ctx={ctx}
            sessionId={route.sessionId}
            matchId={route.matchId}
            onBackToMatch={() => setRoute({ name: 'match', matchId: route.matchId })}
            onExit={() => setRoute({ name: 'match', matchId: route.matchId })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'number_guessing', sessionId })}
          />
        )}
        {route.name === 'play-match' && route.gameId === 'focus_rush' && (
          <FocusPlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            matchId={route.matchId}
            onBackToMatch={() => setRoute({ name: 'match', matchId: route.matchId })}
            onExit={() => setRoute({ name: 'match', matchId: route.matchId })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'focus_rush', sessionId })}
          />
        )}
        {route.name === 'play' && route.gameId === 'color_sequence' && (
          <ColorPlayScreen
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'color_sequence', sessionId })}
          />
        )}
        {route.name === 'play' && route.gameId === 'reflex_rush' && (
          <ReflexPlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'reflex_rush', sessionId })}
          />
        )}
        {route.name === 'play' && route.gameId === 'perfect_second' && (
          <PerfectPlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'perfect_second', sessionId })}
          />
        )}
        {route.name === 'play' && route.gameId === 'maze_race' && (
          <MazePlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'maze_race', sessionId })}
          />
        )}
        {route.name === 'play' && route.gameId === 'paint_mix' && (
          <PaintMixPlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
          />
        )}
        {route.name === 'play' && route.gameId === 'escape_the_ring' && (
          <EscapeTheRingScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
          />
        )}
        {route.name === 'play' && route.gameId === 'crush_master' && (
          <CrushMasterScreen
            key={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
          />
        )}
        {route.name === 'play' && route.gameId === 'paint_studio' && (
          <PaintStudioScreen
            key={route.sessionId}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
          />
        )}
        {route.name === 'play' && route.gameId === 'scissor_split' && (
          <ScissorSplitScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
          />
        )}
        {route.name === 'play' &&
        route.gameId !== 'color_sequence' &&
        route.gameId !== 'reflex_rush' &&
        route.gameId !== 'perfect_second' &&
        route.gameId !== 'maze_race' &&
        route.gameId !== 'focus_rush' &&
        route.gameId !== 'paint_mix' &&
        route.gameId !== 'escape_the_ring' &&
        route.gameId !== 'scissor_split' &&
        route.gameId !== 'crush_master' &&
        route.gameId !== 'paint_studio' &&
        (
          <PlayScreen
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'number_guessing', sessionId })}
          />
        )}
        {route.name === 'play' && route.gameId === 'focus_rush' && (
          <FocusPlayScreen
            key={route.sessionId}
            ctx={ctx}
            sessionId={route.sessionId}
            onExit={() => setRoute({ name: 'games' })}
            onReplay={(sessionId) => setRoute({ name: 'play', gameId: 'focus_rush', sessionId })}
          />
        )}
        {route.name === 'leaderboard' && <LeaderboardScreen ctx={ctx} />}
        {route.name === 'profile' && (
          <ProfileScreen ctx={ctx} onViewHistory={() => setRoute({ name: 'history' })} />
        )}
        {route.name === 'history' && (
          <HistoryScreen ctx={ctx} onBack={() => setRoute({ name: 'profile' })} />
        )}
      </div>
      {route.name !== 'play' && route.name !== 'play-match' && route.name !== 'match' && (
        <BottomNav tab={tab} onChange={(t) => setRoute({ name: t })} />
      )}
    </div>
  );
}
