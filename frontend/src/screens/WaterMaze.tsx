/** Water Maze: premium 3D-style maze where water flows from reservoir using DFS with backtracking. */
import { useCallback, useEffect, useRef, useState } from 'react';

type Cell = {
  r: number;
  c: number;
  walls: { top: boolean; bottom: boolean; left: boolean; right: boolean };
  waterLevel: number; // 0=empty, 0.5=flowing, 1=filled
};

type WaterState = {
  r: number;
  c: number;
  stack: [number, number][];
  visited: Set<string>;
  cellState: Map<string, 'empty' | 'flowing' | 'filled'>;
  speed: number;
  isAtExit: boolean;
};

const SPEEDS = { slow: 1, normal: 2, fast: 4 };
const DEFAULT_SPEED = 'normal';
const ROWS = 12;
const COLS = 12;

function cellKey(r: number, c: number): string {
  return `${r},${c}`;
}

function generateMaze(rows: number, cols: number): Cell[][] {
  const cells: Cell[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: Cell[] = [];
    for (let c = 0; c < cols; c++) {
      row.push({ r, c, walls: { top: true, bottom: true, left: true, right: true }, waterLevel: 0 });
    }
    cells.push(row);
  }

  // Iterative DFS maze generation using an explicit stack and a visited set.
  // (Recursive version caused "Maximum call stack size exceeded" because the
  //  visited check relied on walls.top, which could still be true for an
  //  already-visited cell, leading to infinite recursion.)
  const visited = new Set<string>();
  const stack: [number, number][] = [[0, 0]];
  visited.add(cellKey(0, 0));

  while (stack.length > 0) {
    const [r, c] = stack[stack.length - 1];
    // Pick a random unvisited neighbor
    const dirs = shuffleArray(['top', 'bottom', 'left', 'right']);
    let advanced = false;
    for (const d of dirs) {
      let nr = r, nc = c;
      if (d === 'top') nr--;
      else if (d === 'bottom') nr++;
      else if (d === 'left') nc--;
      else if (d === 'right') nc++;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const nKey = cellKey(nr, nc);
      if (visited.has(nKey)) continue;
      // Carve passage
      if (d === 'top') { cells[r][c].walls.top = false; cells[nr][nc].walls.bottom = false; }
      else if (d === 'bottom') { cells[r][c].walls.bottom = false; cells[nr][nc].walls.top = false; }
      else if (d === 'left') { cells[r][c].walls.left = false; cells[nr][nc].walls.right = false; }
      else if (d === 'right') { cells[r][c].walls.right = false; cells[nr][nc].walls.left = false; }
      visited.add(nKey);
      stack.push([nr, nc]);
      advanced = true;
      break;
    }
    if (!advanced) {
      // Dead end: backtrack
      stack.pop();
    }
  }
  // exit cell: ensure opening down and right
  cells[rows - 1][cols - 1].walls.bottom = false;
  cells[rows - 1][cols - 1].walls.right = false;

  return cells;
}

function shuffleArray<T>(arr: T[]): T[] {
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function WaterMazeScreen({ onExit }: { onExit: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const animRef = useRef<number>(0);

  const [rows, setRows] = useState(ROWS);
  const [cols, setCols] = useState(COLS);
  const [maze, setMaze] = useState<Cell[][]>([]);
  const [water, setWater] = useState<WaterState | null>(null);
  const [phase, setPhase] = useState<'idle' | 'running' | 'paused' | 'finished'>('idle');
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>(DEFAULT_SPEED);
  const lastStepRef = useRef(0);
  const [showControls, setShowControls] = useState(true);
  const [isMuted, setIsMuted] = useState(false);

  const timeRef = useRef(0);

  // Init maze + water state on mount
  useEffect(() => {
    const newMaze = generateMaze(rows, cols);
    setMaze(newMaze);
    setWater({
      r: 0,
      c: 0,
      stack: [],
      visited: new Set([cellKey(0, 0)]),
      cellState: new Map([[cellKey(0, 0), 'flowing']]),
      speed: SPEEDS.normal,
      isAtExit: false,
    });
  }, [rows, cols]);

  useEffect(() => {
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, []);

  // Water simulation step using DFS with backtracking
  const stepWater = useCallback(() => {
    if (!water) return;
    const now = Date.now();
    const delay = 1000 / (SPEEDS[speed] * 2);
    if (now - lastStepRef.current < delay) return;
    lastStepRef.current = now;
    const { r, c, stack, visited, cellState } = water;
    const cell = maze[r]?.[c];
    if (!cell) return;

    // Work on copies so we compute the entire next state before updating React.
    const nextVisited = new Set(visited);
    const nextCellState = new Map(cellState);
    const nextStack: [number, number][] = [...stack];

    const dirs = [
      { dr: -1, dc: 0, key: 'top' },
      { dr: 1, dc: 0, key: 'bottom' },
      { dr: 0, dc: -1, key: 'left' },
      { dr: 0, dc: 1, key: 'right' },
    ];

    const shuffled = shuffleArray([...dirs]);

    let moved = false;
    let isExit = false;
    let nextR = r;
    let nextC = c;

    for (const dir of shuffled) {
      const nr = r + dir.dr;
      const nc = c + dir.dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const wall = dir.key === 'top' ? cell.walls.top :
        dir.key === 'bottom' ? cell.walls.bottom :
        dir.key === 'left' ? cell.walls.left : cell.walls.right;
      if (wall) continue;
      const nKey = cellKey(nr, nc);
      if (nextVisited.has(nKey)) continue; // already explored

      // Move to this neighbor
      nextVisited.add(nKey);
      nextCellState.set(nKey, 'flowing');
      nextStack.push([r, c]);
      nextR = nr;
      nextC = nc;
      isExit = nr === rows - 1 && nc === cols - 1;
      // mark current cell as filled (water has left it)
      nextCellState.set(cellKey(r, c), 'filled');
      moved = true;
      break;
    }

    if (!moved) {
      if (nextStack.length === 0) {
        // No more cells to explore
        setPhase('finished');
        // Still update state to mark current filled
        nextCellState.set(cellKey(r, c), 'filled');
        setWater({
          r,
          c,
          stack: nextStack,
          visited: nextVisited,
          cellState: nextCellState,
          speed: SPEEDS[speed],
          isAtExit: false,
        });
        return;
      }
      const prev = nextStack.pop()!;
      nextCellState.set(cellKey(r, c), 'filled');
      nextR = prev[0];
      nextC = prev[1];
    }

    // Single state update per step
    setWater({
      r: nextR,
      c: nextC,
      stack: nextStack,
      visited: nextVisited,
      cellState: nextCellState,
      speed: SPEEDS[speed],
      isAtExit: isExit,
    });

    if (isExit) {
      setPhase('finished');
    }
  }, [water, maze, rows, cols, speed]);

  // Play sound
  const playSound = useCallback((name: 'start' | 'water' | 'reverse' | 'win') => {
    if (isMuted) return;
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);

      let freq: number, type: OscillatorType, duration: number, gainValue: number;

      switch (name) {
        case 'start':
          freq = 440; type = 'sine'; duration = 0.15; gainValue = 0.3;
          break;
        case 'water':
          freq = 523; type = 'sine'; duration = 0.05; gainValue = 0.1;
          break;
        case 'reverse':
          freq = 294; type = 'triangle'; duration = 0.1; gainValue = 0.15;
          break;
        case 'win':
          freq = 523; type = 'sine'; duration = 0.3; gainValue = 0.4;
          // play ascending notes
          for (let i = 0; i < 3; i++) {
            setTimeout(() => {
              const osc = ctx.createOscillator();
              const gain2 = ctx.createGain();
              osc.connect(gain2);
              gain2.connect(ctx.destination);
              osc.frequency.setValueAtTime(523 * Math.pow(2, i / 12), ctx.currentTime);
              osc.type = 'sine';
              gain2.gain.setValueAtTime(0.2, ctx.currentTime);
              gain2.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);
              osc.start(ctx.currentTime);
              osc.stop(ctx.currentTime + duration);
            }, i * 100);
          }
          return;
        default:
          return;
      }

      oscillator.frequency.setValueAtTime(freq, ctx.currentTime);
      oscillator.type = type;
      gain.gain.setValueAtTime(gainValue, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);
      oscillator.start(ctx.currentTime);
      oscillator.stop(ctx.currentTime + duration);
    } catch (e) {
      console.error('Sound error:', e);
    }
  }, [isMuted]);

  const toggleMute = useCallback(() => {
    setIsMuted(m => !m);
  }, []);

  // animation loop – draws each frame while running
  const loop = useCallback((_timestamp: number) => {
    timeRef.current += 0.016;
    if (phase === 'running') {
      stepWater();
    }
    drawCanvas();
    animRef.current = requestAnimationFrame(loop);
  }, [phase, stepWater]);

  const drawCanvas = useCallback(() => {
    if (!canvasRef.current || !containerRef.current) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const rect = container.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0b0d0e';
    ctx.fillRect(0, 0, w, h);

    const cellSize = Math.min(w / cols, h / rows) * 0.9;
    const marginX = (w - cellSize * cols) / 2;
    const marginY = (h - cellSize * rows) / 2;

    // Draw reservoir at top center
    drawReservoir(ctx, w, h, cellSize, marginX, marginY, rows, cols, timeRef.current);

    // Draw maze walls with 3D effect
    drawMazeWalls(ctx, maze, rows, cols, cellSize, marginX, marginY);

    // Draw water
    drawWater(ctx, water, maze, rows, cols, cellSize, marginX, marginY, timeRef.current);

    // Draw start point (green)
    const startX = marginX + 0 * cellSize + cellSize / 2;
    const startY = marginY + 0 * cellSize + cellSize / 2;
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(startX, startY, cellSize * 0.26, 0, Math.PI * 2);
    ctx.fill();

    // Draw exit point (gold)
    const exitX = marginX + (cols - 1) * cellSize + cellSize / 2;
    const exitY = marginY + (rows - 1) * cellSize + cellSize / 2;
    ctx.fillStyle = '#f6e05e';
    ctx.beginPath();
    ctx.arc(exitX, exitY, cellSize * 0.26, 0, Math.PI * 2);
    ctx.fill();
  }, [maze, water, rows, cols]);

  useEffect(() => {
    animRef.current = requestAnimationFrame(loop);
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, [loop]);

  const startSimulation = useCallback(() => {
    setPhase('running');
    playSound('start');
  }, [playSound]);

  const togglePause = useCallback(() => {
    setPhase(p => p === 'running' ? 'paused' : 'running');
  }, []);

  const restart = useCallback(() => {
    setPhase('idle');
    const newMaze = generateMaze(rows, cols);
    setMaze(newMaze);
    setWater({
      r: 0,
      c: 0,
      stack: [],
      visited: new Set([cellKey(0, 0)]),
      cellState: new Map([[cellKey(0, 0), 'flowing']]),
      speed: SPEEDS[speed],
      isAtExit: false,
    });
  }, [rows, cols, speed]);

  const handleSpeedChange = (s: keyof typeof SPEEDS) => {
    setSpeed(s);
    restart();
  };

  return (
    <div
      className="flex min-w-0 flex-col overflow-hidden"
      style={{ height: 'calc(100dvh - 112px)', minHeight: 600 }}
    >
      <div className="flex shrink-0 items-center justify-between">
        <button onClick={onExit} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-300 active:scale-95" aria-label="Back to lobby">
          ← Lobby
        </button>
        <button onClick={restart} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-amber-300 active:scale-95" aria-label="Restart">
          ↻ Restart
        </button>
        <button onClick={startSimulation} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-green-300 active:scale-95" aria-label="Start Simulation">
          ▶ Start
        </button>
        <button onClick={togglePause} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-cyan-300 active:scale-95">
          {phase === 'running' ? '⏸️ Pause' : '▶️ Resume'}
        </button>
        <button onClick={toggleMute} className="rounded-xl bg-panel px-3 py-1.5 text-sm font-semibold text-slate-300 active:scale-95">
          {isMuted ? '🔇 Off' : '🔊 On'}
        </button>
      </div>

      {showControls ? (
        <div className="max-h-[55%] min-h-0 shrink-0 overflow-y-auto rounded-3xl bg-panel p-4 shadow-card space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">Speed</span>
            <select
              value={speed}
              onChange={(e) => handleSpeedChange(e.target.value as keyof typeof SPEEDS)}
              className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-white"
            >
              <option value="slow">Slow</option>
              <option value="normal" selected>Normal</option>
              <option value="fast">Fast</option>
            </select>
          </div>

          <div className="space-y-2">
            <p className="text-xs text-slate-400">Maze size</p>
            <div className="flex items-center justify-between">
              <button
                onClick={() => setRows(r => Math.max(6, r - 1))}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-slate-300 active:scale-95"
              >
                -
              </button>
              <span className="text-xs font-bold text-white">{rows}×{cols}</span>
              <button
                onClick={() => setRows(r => Math.min(20, r + 1))}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-slate-300 active:scale-95"
              >
                +
              </button>
            </div>
            <div className="flex items-center justify-between">
              <button
                onClick={() => setCols(c => Math.max(6, c - 1))}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-slate-300 active:scale-95"
              >
                -
              </button>
              <span className="text-xs font-bold text-white">{cols}</span>
              <button
                onClick={() => setCols(c => Math.min(20, c + 1))}
                className="rounded-xl bg-navy px-2 py-1.5 text-xs font-bold text-slate-300 active:scale-95"
              >
                +
              </button>
            </div>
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
          />
          {phase === 'finished' && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-slate-950/55">
              <div className="rounded-3xl border border-cyan-300/70 bg-slate-900/95 px-7 py-6 text-center shadow-2xl">
                <div className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">Success!</div>
                <div className="mt-2 text-4xl font-black tabular-nums text-cyan-300 drop-shadow-[0_0_18px_rgba(34,211,238,0.9)]">🏁</div>
                <div className="mt-1 text-sm font-bold uppercase tracking-wider text-white">Water reached the exit</div>
                <button
                  onClick={restart}
                  className="mt-3 rounded-xl bg-gradient-to-r from-neon-purple to-neon-cyan py-2.5 text-sm font-bold text-white shadow-glow active:scale-95"
                >
                  Restart
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {showControls && (
        <div className="flex min-h-[44px] min-w-0 flex-1 items-stretch justify-stretch overflow-hidden">
          <button
            onClick={() => setShowControls((v) => !v)}
            className="flex-1 rounded-xl bg-panel py-1.5 text-[11px] font-bold text-slate-300 active:scale-95"
          >
            {showControls ? 'Hide controls' : 'Show controls'}
          </button>
        </div>
      )}
    </div>
  );
}

// Helper functions for drawing
function drawReservoir(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cellSize: number,
  marginX: number,
  marginY: number,
  rows: number,
  cols: number,
  time: number
) {
  void h; void marginX; void rows; // unused but kept for signature
  const centerX = w / 2;
  const topY = -marginY - 30; // extend beyond top edge
  const reservoirWidth = cellSize * cols * 0.8;
  const reservoirHeight = cellSize * 2;

  // Inverted triangular/funnel shape
  const topWidth = reservoirWidth * 1.3;
  const bottomWidth = reservoirWidth * 0.3;

  // Draw reservoir body with gradient (blue with cyan highlights)
  const gradient = ctx.createLinearGradient(centerX, topY, centerX, topY + reservoirHeight);
  gradient.addColorStop(0, 'rgba(0, 100, 200, 0.9)');
  gradient.addColorStop(0.3, 'rgba(0, 150, 255, 0.8)');
  gradient.addColorStop(0.7, 'rgba(0, 200, 255, 0.6)');
  gradient.addColorStop(1, 'rgba(0, 100, 180, 0.8)');

  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(centerX - topWidth / 2, topY);
  ctx.lineTo(centerX + topWidth / 2, topY);
  ctx.lineTo(centerX + bottomWidth / 2, topY + reservoirHeight);
  ctx.lineTo(centerX - bottomWidth / 2, topY + reservoirHeight);
  ctx.closePath();
  ctx.fill();

  // Add glossy highlights
  const highlightGradient = ctx.createLinearGradient(centerX - topWidth / 2, topY, centerX + topWidth / 2, topY);
  highlightGradient.addColorStop(0, 'rgba(255, 255, 255, 0)');
  highlightGradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.4)');
  highlightGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = highlightGradient;
  ctx.fillRect(centerX - topWidth / 2, topY, topWidth, reservoirHeight * 0.3);

  // Add water pouring animation
  const waterY = topY + reservoirHeight + 5;
  const waterHeight = 15 + Math.sin(time * 3) * 5;
  ctx.fillStyle = 'rgba(0, 150, 255, 0.8)';
  ctx.fillRect(centerX - bottomWidth / 2, waterY, bottomWidth, waterHeight);

  // Add cyan shimmer
  ctx.fillStyle = 'rgba(0, 255, 255, 0.3)';
  ctx.fillRect(centerX - bottomWidth / 2, waterY, bottomWidth, waterHeight * 0.3);
}

function drawMazeWalls(
  ctx: CanvasRenderingContext2D,
  maze: Cell[][],
  rows: number,
  cols: number,
  cellSize: number,
  marginX: number,
  marginY: number
) {
  const thickness = cellSize * 0.15;

  // Draw outer border walls
  ctx.strokeStyle = '#2d353f';
  ctx.lineWidth = thickness;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Top border
  ctx.beginPath();
  ctx.moveTo(marginX, marginY);
  ctx.lineTo(marginX + cols * cellSize, marginY);
  ctx.stroke();

  // Left border
  ctx.beginPath();
  ctx.moveTo(marginX, marginY);
  ctx.lineTo(marginX, marginY + rows * cellSize);
  ctx.stroke();

  // Right border
  ctx.beginPath();
  ctx.moveTo(marginX + cols * cellSize, marginY);
  ctx.lineTo(marginX + cols * cellSize, marginY + rows * cellSize);
  ctx.stroke();

  // Bottom border
  ctx.beginPath();
  ctx.moveTo(marginX, marginY + rows * cellSize);
  ctx.lineTo(marginX + cols * cellSize, marginY + rows * cellSize);
  ctx.stroke();

  // Draw internal walls with 3D effect
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = maze[r][c];
      const x = marginX + c * cellSize;
      const y = marginY + r * cellSize;

      // Draw walls with gradient for 3D effect
      if (cell.walls.top) {
        draw3DWall(ctx, x, y, x + cellSize, y, thickness);
      }
      if (cell.walls.bottom) {
        draw3DWall(ctx, x, y + cellSize, x + cellSize, y + cellSize, thickness);
      }
      if (cell.walls.left) {
        draw3DWall(ctx, x, y, x, y + cellSize, thickness);
      }
      if (cell.walls.right) {
        draw3DWall(ctx, x + cellSize, y, x + cellSize, y + cellSize, thickness);
      }
    }
  }
}

function draw3DWall(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  thickness: number
) {
  // Draw shadow
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = thickness + 2;
  ctx.beginPath();
  ctx.moveTo(x1 + 1, y1 + 1);
  ctx.lineTo(x2 + 1, y2 + 1);
  ctx.stroke();

  // Draw main wall with gradient
  const gradient = ctx.createLinearGradient(x1, y1, x1 + 5, y1 + 5);
  gradient.addColorStop(0, '#5a6b7d');
  gradient.addColorStop(0.5, '#2d353f');
  gradient.addColorStop(1, '#1e242e');
  ctx.strokeStyle = gradient;
  ctx.lineWidth = thickness;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // Draw highlight edge
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawWater(
  ctx: CanvasRenderingContext2D,
  water: WaterState | null,
  maze: Cell[][],
  rows: number,
  cols: number,
  cellSize: number,
  marginX: number,
  marginY: number,
  time: number
) {
  void maze;
  if (!water) return;

  const cellState = water.cellState;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const key = cellKey(r, c);
      const state = cellState.get(key);
      const x = marginX + c * cellSize;
      const y = marginY + r * cellSize;

      if (state === 'filled') {
        // Deep blue filled corridor with glossy effect
        const gradient = ctx.createLinearGradient(x, y, x + cellSize, y + cellSize);
        gradient.addColorStop(0, 'rgba(0, 80, 160, 0.9)');
        gradient.addColorStop(0.5, 'rgba(0, 120, 200, 0.8)');
        gradient.addColorStop(1, 'rgba(0, 60, 140, 0.9)');
        ctx.fillStyle = gradient;
        ctx.fillRect(x + 2, y + 2, cellSize - 4, cellSize - 4);

        // Add cyan reflection
        ctx.fillStyle = 'rgba(0, 200, 255, 0.2)';
        ctx.fillRect(x + 2, y + 2, cellSize - 4, cellSize / 4);

        // Add subtle ripple
        const ripple = Math.sin(time * 2 + r * 0.5 + c * 0.5) * 0.5 + 0.5;
        ctx.fillStyle = `rgba(0, 255, 255, ${ripple * 0.15})`;
        ctx.fillRect(x + 2, y + 2, cellSize - 4, cellSize - 4);
      } else if (state === 'flowing') {
        // Flowing water with glossy liquid appearance
        const gradient = ctx.createRadialGradient(
          x + cellSize / 2, y + cellSize / 2, 0,
          x + cellSize / 2, y + cellSize / 2, cellSize * 0.5
        );
        gradient.addColorStop(0, 'rgba(0, 180, 255, 0.95)');
        gradient.addColorStop(0.5, 'rgba(0, 120, 220, 0.9)');
        gradient.addColorStop(1, 'rgba(0, 80, 180, 0.7)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(x + cellSize / 2, y + cellSize / 2, cellSize * 0.35, 0, Math.PI * 2);
        ctx.fill();

        // Add bright cyan edge
        ctx.strokeStyle = 'rgba(0, 255, 255, 0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x + cellSize / 2, y + cellSize / 2, cellSize * 0.35, 0, Math.PI * 2);
        ctx.stroke();

        // Add white/cyan highlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
        ctx.beginPath();
        ctx.arc(x + cellSize / 2 - cellSize * 0.1, y + cellSize / 2 - cellSize * 0.1, cellSize * 0.08, 0, Math.PI * 2);
        ctx.fill();

        // Add ripple animation
        const rippleRadius = cellSize * 0.2 + Math.sin(time * 4) * cellSize * 0.05;
        ctx.strokeStyle = `rgba(0, 255, 255, ${0.5 + Math.sin(time * 4) * 0.3})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x + cellSize / 2, y + cellSize / 2, rippleRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}