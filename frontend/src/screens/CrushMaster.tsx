import { useCallback, useEffect, useRef, useState } from 'react';
import { playSound, useAudioScope } from '../audio';
import {
  MATERIAL_CONFIGS,
  type MaterialConfig,
  type MaterialRarity,
} from '../games/crush-master/crushMaster.types';
import {
  getComboMultiplierText,
  getQualityMultiplierText,
} from '../games/crush-master/crushScoring';

type GameStates = 'ready' | 'pressing' | 'crushing' | 'releasing' | 'reward' | 'paused' | 'game_over';

export function CrushMasterScreen({
  onExit,
}: {
  onExit: () => void;
}) {
  useAudioScope();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationFrameRef = useRef<number | null>(null);
  const canvasElementRef = useRef<HTMLCanvasElement>(null);

  const [state, setState] = useState<GameStates>('ready');
  const [crushActive, setCrushActive] = useState(false);

  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [objectsCrushed, setObjectsCrushed] = useState(0);

  const [currentMaterial, setCurrentMaterial] = useState<MaterialRarity>('common');
  const [currentObject, setCurrentObject] = useState<{ id: string; material: MaterialRarity; x: number; y: number; width: number; height: number; rotation: number } | null>(null);

  const [level, setLevel] = useState(1);
  const [xp, setXp] = useState(0);
  const [xpToNextLevel, setXpToNextLevel] = useState(100);
  // const [levelProgress, setLevelProgress] = useState(0); // Removed due to unused

  const [showResult, setShowResult] = useState(false);
  const [resultData, setResultData] = useState<{
    quality: 'normal' | 'full' | 'perfect';
    points: number;
    comboMultiplier: number;
    materialName: string;
  } | null>(null);

  const [soundEnabled, setSoundEnabled] = useState(true);

  const [lastCrushTime, setLastCrushTime] = useState(0);
  const crushCooldown = 500;

  const getMaterialConfig = (rarity: MaterialRarity): MaterialConfig => {
    return MATERIAL_CONFIGS[rarity];
  };

  useEffect(() => {
    try {
      const stored = localStorage.getItem('crushMasterBestScore');
      if (stored) setBestScore(parseInt(stored, 10));
    } catch { }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('crushMasterBestScore', bestScore.toString());
    } catch { }
  }, [bestScore]);

  const handleCrush = useCallback(() => {
    const now = Date.now();
    if (now - lastCrushTime < crushCooldown) return;
    if (state !== 'ready') return;

    setLastCrushTime(now);
    setState('pressing');
    setCrushActive(true);

    if (soundEnabled) {
      playSound('hydraulicMotor');
    }

    animateCrushCycle();
  }, [state, soundEnabled, lastCrushTime]);

  const animateCrushCycle = () => {
    // Simple animation - just update state and show result
    if (!canvasRef.current) return;

    const materialConfig = getMaterialConfig(currentMaterial);
    const basePoints = materialConfig?.basePoints || 10;
    const quality = 'normal';
    const qualityMultiplier = { normal: 1.0, full: 1.5, perfect: 2.0 }[quality] || 1.0;
    const comboMultiplier = getComboMultiplierValue(combo);
    const points = Math.floor(basePoints * qualityMultiplier * comboMultiplier);

    setScore((s) => s + points);
    setCombo((c) => Math.min(c + 1, 50));
    setObjectsCrushed((o) => o + 1);

    setShowResult(true);
    setResultData({
      quality,
      points,
      comboMultiplier,
      materialName: materialConfig?.name || 'Object',
    });

    setTimeout(() => {
      setShowResult(false);
      setCurrentObject(null);
      setState('ready');
    }, 2000);
  };


  const getComboMultiplierValue = (combo: number): number => {
    if (combo >= 20) return 2.0;
    if (combo >= 10) return 1.5;
    if (combo >= 5) return 1.2;
    return 1.0;
  };

  const spawnNextObject = useCallback(() => {
    const levelMultiplier = Math.min(level / 5, 1);
    const roll = Math.random();

    let material: MaterialRarity;
    if (roll < 0.7 * (1 - levelMultiplier)) {
      material = 'common';
    } else if (roll < 0.85 * (1 - levelMultiplier)) {
      material = 'uncommon';
    } else if (roll < 0.95 * (1 - levelMultiplier)) {
      material = 'rare';
    } else if (roll < 0.99 * (1 - levelMultiplier)) {
      material = 'epic';
    } else {
      material = 'legendary';
    }

    setCurrentMaterial(material);

    const x = (Math.random() - 0.5) * 150;
    const y = 50;

    setCurrentObject({
      id: `obj-${Date.now()}`,
      material,
      x,
      y,
      width: 40,
      height: 40,
      rotation: 0,
    });

  },
    [level]);

  const handleButtonPress = useCallback(() => {
    handleCrush();
  }, [handleCrush]);

  const handleRestart = useCallback(() => {
    setScore(0);
    setCombo(0);
    setObjectsCrushed(0);
    setLevel(1);
    setXp(0);
    setXpToNextLevel(100);
    setBestCombo(0);
    setBestScore(Math.max(bestScore, score));
    spawnNextObject();
    setState('ready');
  }, [score, bestCombo, bestScore, objectsCrushed, level, xp, xpToNextLevel]);

  const handleSoundToggle = useCallback(() => {
    setSoundEnabled((s) => {
      const next = !s;
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    spawnNextObject();
  }, [spawnNextObject]);

  // Simple canvas rendering - just draw the object
  useEffect(() => {
    if (!canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const pixelWidth = canvas.width / dpr;
    const pixelHeight = canvas.height / dpr;
    const centerX = pixelWidth / 2;
    const centerY = pixelHeight / 2;

    const draw = () => {
      if (!currentObject) return;

      ctx2d.clearRect(0, 0, pixelWidth, pixelHeight);

      const materialConfig = getMaterialConfig(currentMaterial);
      if (!materialConfig) return;

      ctx2d.fillStyle = '#0a0e1a';
      ctx2d.fillRect(0, 0, pixelWidth, pixelHeight);

      // Draw object based on material
      ctx2d.fillStyle = materialConfig.color;
      ctx2d.beginPath();

      switch (currentMaterial) {
        case 'common':
          ctx2d.arc(centerX + currentObject.x, centerY + currentObject.y, Math.min(currentObject.width, currentObject.height) / 2, 0, Math.PI * 2);
          break;
        case 'uncommon':
          ctx2d.fillRect(centerX + currentObject.x - currentObject.width / 2, centerY + currentObject.y - currentObject.height / 2, currentObject.width, currentObject.height);
          break;
        case 'slime':
          ctx2d.fillStyle = '#38bdf8';
          ctx2d.beginPath();
          ctx2d.arc(centerX + currentObject.x, centerY + currentObject.y, Math.min(currentObject.width, currentObject.height) / 2, 0, Math.PI * 2);
          ctx2d.fill();
          break;
        default:
          ctx2d.arc(centerX + currentObject.x, centerY + currentObject.y, Math.min(currentObject.width, currentObject.height) / 2, 0, Math.PI * 2);
      }

      ctx2d.fill();

      // Draw outline
      ctx2d.strokeStyle = materialConfig.rarityColor;
      ctx2d.lineWidth = 2;
      ctx2d.beginPath();

      switch (currentMaterial) {
        case 'common':
          ctx2d.arc(centerX + currentObject.x, centerY + currentObject.y, Math.min(currentObject.width, currentObject.height) / 2, 0, Math.PI * 2);
          break;
        case 'uncommon':
          ctx2d.rect(centerX + currentObject.x - currentObject.width / 2, centerY + currentObject.y - currentObject.height / 2, currentObject.width, currentObject.height);
          break;
        default:
          ctx2d.arc(centerX + currentObject.x, centerY + currentObject.y, Math.min(currentObject.width, currentObject.height) / 2, 0, Math.PI * 2);
      }

      ctx2d.stroke();
    };

    draw();
  }, [currentObject, currentMaterial]);

  useEffect(() => {
    const handleResize = () => {
      if (canvasRef.current) {
        canvasRef.current.dispatchEvent(new Event('resize'));
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return (
    <div
      className="flex min-w-0 flex-col overflow-hidden"
      style={{
        height: 'calc(100dvh - 112px)',
        minHeight: 640,
        background: 'linear-gradient(180deg, #0a0e1a 0%, #1a2234 100%)',
      }}
    >
      <div
        className="flex shrink-0 items-center justify-between px-4 py-3"
        style={{
          background: 'rgba(10, 14, 26, 0.8)',
          backdropFilter: 'blur(10px)',
        }}
      >
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold text-white">CRUSH MASTER</h1>
          <button
            onClick={() => {
              handleSoundToggle();
              onExit();
            }}
            className="rounded-xl bg-navy px-3 py-1.5 text-xs font-bold text-white active:scale-95"
            aria-label="Toggle sound"
          >
            {soundEnabled ? '🔊' : '🔇'}
          </button>
        </div>

        <div className="flex items-center gap-4">
          <div className="rounded-2xl bg-panel px-3 py-2 text-sm font-semibold text-white">Level {level}</div>
          <div className="rounded-2xl bg-panel px-3 py-2 text-sm font-semibold text-white">Score: {score}</div>
          <div className="rounded-2xl bg-panel px-3 py-2 text-sm font-semibold text-white">Combo: {combo}</div>
        </div>
      </div>

      <div className="flex min-h-[400px] min-w-0 flex-1 items-stretch justify-stretch overflow-hidden">
        <div
          // @ts-ignore
          ref={canvasElementRef}
          className="relative h-[500px] w-full min-w-0 flex-1 overflow-hidden bg-navy rounded-t-xl"
          style={{ touchAction: 'none' }}
        >
          {/* Canvas content drawn by useEffect above */}
        </div>

        {currentObject && (
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
          >
            <div
              className={`relative w-24 h-24 rounded-2xl ${getMaterialRarityColor(currentMaterial)} shadow-lg`}
              style={{ transform: `translate(${currentObject.x}px, ${currentObject.y}px) rotate(${currentObject.rotation}deg)` }}
            >
              <span
                className="absolute inset-0 flex items-center justify-center text-xs font-bold text-white"
              >
                {currentMaterial === 'common' ? '🎾' : currentMaterial === 'uncommon' ? '📦' : currentMaterial === 'rare' ? '🏖️' : currentMaterial === 'epic' ? '💎' : '🔧'}
              </span>
            </div>
            <div className="absolute bottom-1 left-1/2 -translate-x-1/2 text-xs font-medium text-purple-400">
              {getMaterialConfig(currentMaterial)?.name}
            </div>
          </div>
        )}

        <div
          className="absolute bottom-0 left-1/2 -translate-x-1/2 w-24 h-4 bg-gray-800 rounded-b-lg shadow-md"
          style={{ width: '200px' }}
        >
          <div className="w-8 h-8 rounded-full bg-navy absolute -bottom-1 -left-1/2 transform -translate-x-1/2" />
        </div>
      </div>

      <div className="flex shrink-0 pt-4">
        <div className="flex justify-center">
          <button
            onClick={handleButtonPress}
            disabled={state !== 'ready' || crushActive}
            className={`rounded-3xl bg-gradient-to-r from-neon-purple to-neon-cyan py-4 px-8 text-lg font-bold text-white shadow-glow ${state !== 'ready' || crushActive ? 'opacity-50 pointer-events-none' : 'hover:bg-white/20 transition-colors'}`}
            aria-label="Crush"
          >
            CRUSH
          </button>
        </div>

        {combo > 1 && (
          <div className="mt-2 text-center">
            <div className="text-sm text-purple-300">{getComboMultiplierText(combo)}</div>
          </div>
        )}

        {currentMaterial && (
          <div className="mt-2 text-center text-sm">
            <div className="text-purple-300 font-medium">{getMaterialConfig(currentMaterial)?.name}</div>
            <div className="text-slate-400">{getQualityMultiplierText('normal')} base</div>
          </div>
        )}
      </div>

      {showResult && resultData && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm"
        >
          <div className="rounded-3xl bg-panel p-8 max-w-md w-full text-center shadow-2xl animate-in">
            <div className="mb-4 text-3xl font-bold slate-300">
              {resultData.quality === 'perfect' ? 'PERFECT!' : resultData.quality === 'full' ? 'FULL FLATTEN' : 'NORMAL CRUSH'}
            </div>

            <div className="mt-4 text-5xl font-black tabular-nums {getQualityColor(resultData.quality)} mt-2">
              {resultData.points.toLocaleString()}
            </div>

            <div className="mt-2 text-sm opacity-70">
              {resultData.materialName} • {resultData.comboMultiplier}x Combo
            </div>

            <div className="mt-6">
              <button
                onClick={spawnNextObject}
                className="w-full rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-sm font-bold text-white shadow-glow active:scale-[0.98]"
              >
                Next Object
              </button>
            </div>
          </div>
        </div>
      )}

      {state === 'game_over' && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm"
        >
          <div className="rounded-3xl bg-panel p-8 max-w-md w-full text-center shadow-2xl">
            <div className="mb-4 text-3xl font-bold text-rose-300">Game Over</div>

            <div className="mt-4 text-5xl font-black tabular-nums text-white mb-2">
              {score.toLocaleString()}
            </div>

            <div className="mt-2 text-sm opacity-70">
              Best: {bestScore.toLocaleString()} • Level {level}
            </div>

            <div className="mt-6 space-y-3">
              <button
                onClick={handleRestart}
                className="w-full rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-3 text-sm font-bold text-white shadow-glow active:scale-[0.98]"
              >
                Play Again
              </button>
              <button
                onClick={() => setState('ready')}
                className="w-full rounded-xl bg-navy py-3 text-sm font-bold text-slate-300 active:scale-95"
              >
                Back to Games
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function getMaterialRarityColor(rarity: MaterialRarity): string {
  const colors: Record<MaterialRarity, string> = {
    common: 'pink-400',
    uncommon: 'purple-400',
    rare: 'yellow-400',
    epic: 'purple-500',
    legendary: 'cyan-500',
    slime: 'lime-400',
  };
  return colors[rarity] || 'pink-400';
}

