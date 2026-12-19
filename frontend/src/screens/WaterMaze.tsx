/** Water Maze: a top-down maze where water flows from start to exit using DFS with backtracking. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { haptic } from '../telegram';
import { playSound } from '../audio';

type Cell = {
  r: number;
  c: number;
  walls: { top: boolean; bottom: boolean; left: boolean; right: boolean };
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

function cellKey(r: number, c: number): string {
  return `${r},${c}`;
}

function generateMaze(rows: number, cols: number): Cell[][] {
  const cells: Cell[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: Cell[] = [];
    for (let c = 0; c < cols; c++) {
      row.push({ r, c, walls: { top: true, bottom: true, left: true, right: true } });
    }
    cells.push(row);
  }

  const visit = (r: number, c: number) => {
    cells[r][c].walls = { top: false, bottom: false, left: false, right: false };
    const dirs = ['top', 'bottom', 'left', 'right'];
    // shuffle without import
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    for (const d of dirs) {
      let nr = r, nc = c;
      if (d === 'top') nr--;
      else if (d === 'bottom') nr++;
      else if (d === 'left') nc--;
      else if (d === 'right') nc++;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && cells[nr][nc].walls.top) {
        // remove wall between current and neighbor
        if (d === 'top') { cells[r][c].walls.top = false; cells[nr][nc].walls.bottom = false; }
        else if (d === 'bottom') { cells[r][c].walls.bottom = false; cells[nr][nc].walls.top = false; }
        else if (d === 'left') { cells[r][c].walls.left = false; cells[nr][nc].walls.right = false; }
        else if (d === 'right') { cells[r][c].walls.right = false; cells[nr][nc].walls.left = false; }
        visit(nr, nc);
      }
    }
  };

  visit(0, 0);
  // exit cell: ensure opening down and right
  cells[rows - 1][cols - 1].walls.bottom = false;
  cells[rows - 1][cols - 1].walls.right = false;

  return cells;
}

export function WaterMazeScreen({ onExit }: { onExit: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const animRef = useRef<number>(0);

  const [rows, setRows] = useState(12);
  const [cols, setCols] = useState(12);
  const [maze, setMaze] = useState<Cell[][]>([]);
  const [water, setWater] = useState<WaterState | null>(null);
  const [phase, setPhase] = useState<'idle' | 'running' | 'paused' | 'finished'>('idle');
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>(DEFAULT_SPEED);
  const [showControls, setShowControls] = useState(true);

  // init maze + water state on mount
  useEffect(() => {
    const newMaze = generateMaze(rows, cols);
    setMaze(newMaze);
    setWater({
      r: 0,
      c: 0,
      stack: [[0, 0]],
      visited: new Set([cellKey(0, 0)]),
      cellState: new Map([[cellKey(0, 0), 'flowing']]),
      speed: SPEEDS.normal,
      isAtExit: false,
    });
  }, [rows, cols]);

  // water simulation step using DFS with backtracking
  const stepWater = useCallback(() => {
    if (!water) return;
    const { r, c, stack, visited, cellState } = water;
    const cell = maze[r]?.[c];
    if (!cell) return;

    // possible directions: up, down, left, right
    const drdc = [
      { dr: -1, dc: 0, key: 'up' },
      { dr: 1, dc: 0, key: 'down' },
      { dr: 0, dc: -1, key: 'left' },
      { dr: 0, dc: 1, key: 'right' },
    ];
    // shuffle for randomness
    const shuffled = [...drdc].sort(() => Math.random() - 0.5);

    let moved = false;
    for (const dir of shuffled) {
      const nr = r + dir.dr;
      const nc = c + dir.dc;
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const wall = dir.key === 'up' ? cell.walls.top :
        dir.key === 'down' ? cell.walls.bottom :
        dir.key === 'left' ? cell.walls.left : cell.walls.right;
      if (wall) continue;
      const nKey = cellKey(nr, nc);
      if (visited.has(nKey)) continue; // already explored

      // check if this is the exit cell (bottom-right)
      const isExit = nr === rows - 1 && nc === cols - 1;

      // move water to new cell
      visited.add(nKey);
      cellState.set(nKey, 'flowing');
      const newStack: [number, number][] = [...stack, [r, c]];
      setWater({
        ...water,
        r: nr,
        c: nc,
        stack: newStack,
        visited,
        cellState,
        isAtExit: isExit,
      });
      moved = true;

      // if we reached exit, finish simulation
      if (isExit) {
        setPhase('finished');
        haptic('success');
        playSound('win');
        return;
      }

      // move only one step per frame
      break;
    }

    if (!moved) {
      // dead end: backtrack
      if (stack.length === 0) {
        // all cells explored, simulation complete
        setPhase('finished');
        haptic('success');
        playSound('win');
        return;
      }
      const prev = stack.pop()!;
      // mark the cell we are leaving (current r,c) as filled
      const curKey = cellKey(r, c);
      cellState.set(curKey, 'filled');
      setWater({
        ...water,
        r: prev[0],
        c: prev[1],
        stack,
        cellState,
      });
      // the previous cell (now current) retains its state ('flowing' or 'filled')
    } else {
      // mark the cell we left as filled (water moved out)
      const leftKey = cellKey(r, c);
      cellState.set(leftKey, 'filled');
      setWater({
        ...water,
        cellState,
      });
    }
  }, [water, maze, rows, cols]);

  // animation loop – draws each frame while running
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
    const ctx2 = canvas.getContext('2d');
    if (!ctx2) return;
    ctx2.scale(dpr, dpr);
    ctx2.fillStyle = '#0a0e1a';
    ctx2.fillRect(0, 0, w, h);

    const cellSize = Math.min(w / cols, h / rows);
    const marginX = (w - cellSize * cols) / 2;
    const marginY = (h - cellSize * rows) / 2;

    // draw maze walls
    ctx2.strokeStyle = '#1e293b';
    ctx2.lineWidth = 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = maze[r][c];
        const x = marginX + c * cellSize;
        const y = marginY + r * cellSize;
        if (!cell.walls.top) ctx2.beginPath(), ctx2.moveTo(x, y), ctx2.lineTo(x + cellSize, y), ctx2.stroke();
        if (!cell.walls.bottom) ctx2.beginPath(), ctx2.moveTo(x, y + cellSize), ctx2.lineTo(x + cellSize, y + cellSize), ctx2.stroke();
        if (!cell.walls.left) ctx2.beginPath(), ctx2.moveTo(x, y), ctx2.lineTo(x, y + cellSize), ctx2.stroke();
        if (!cell.walls.right) ctx2.beginPath(), ctx2.moveTo(x + cellSize, y), ctx2.lineTo(x + cellSize, y + cellSize), ctx2.stroke();
      }
    }

    // draw water fills
    const cellState = water?.cellState;
    if (cellState) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const key = cellKey(r, c);
          const state = cellState.get(key);
          if (state === 'filled') {
            const x = marginX + c * cellSize;
            const y = marginY + r * cellSize;
            // deep-blue filled corridor
            ctx2.fillStyle = 'rgba(0, 100, 200, 0.5)';
            ctx2.fillRect(x + 1, y + 1, cellSize - 2, cellSize - 2);
          } else if (state === 'flowing') {
            const x = marginX + c * cellSize;
            const y = marginY + r * cellSize;
            // flowing water with subtle highlights
            ctx2.fillStyle = 'rgba(0, 200, 255, 0.9)';
            ctx2.beginPath();
            ctx2.arc(x + cellSize / 2, y + cellSize / 2, cellSize * 0.32, 0, Math.PI * 2);
            ctx2.fill();
            // highlight
            ctx2.fillStyle = 'rgba(200, 230, 255, 0.35)';
            ctx2.beginPath();
            ctx2.arc(x + cellSize / 2 - cellSize * 0.05, y + cellSize / 2 - cellSize * 0.05, cellSize * 0.08, 0, Math.PI * 2);
            ctx2.fill();
          }
        }
      }
    }

    // draw start point (green)
    const startX = marginX + 0 * cellSize + cellSize / 2;
    const startY = marginY + 0 * cellSize + cellSize / 2;
    ctx2.fillStyle = '#22c55e';
    ctx2.beginPath();
    ctx2.arc(startX, startY, cellSize * 0.26, 0, Math.PI * 2);
    ctx2.fill();

    // draw exit point (gold)
    const exitX = marginX + (cols - 1) * cellSize + cellSize / 2;
    const exitY = marginY + (rows - 1) * cellSize + cellSize / 2;
    ctx2.fillStyle = '#f6e05e';
    ctx2.beginPath();
    ctx2.arc(exitX, exitY, cellSize * 0.26, 0, Math.PI * 2);
    ctx2.fill();

    // UI overlay text
    ctx2.fillStyle = '#cbd5e1';
    ctx2.font = '13px Space Grotesk';
    ctx2.textAlign = 'left';
    ctx2.fillText('Water Maze', 10, 30);
    ctx2.fillText(`Phase: ${phase}`, 10, 50);
    ctx2.fillText(`Speed: ${String(speed)}`, 10, 70);
  }, [maze, water, rows, cols, phase, speed]);

  // animation loop – draws each frame while running / paused
  const loop = useCallback((_timestamp: number) => {
    if (phase === 'running') {
      stepWater();
      drawCanvas();
    }
    animRef.current = requestAnimationFrame(loop);
  }, [phase, stepWater, drawCanvas]);

  useEffect(() => {
    animRef.current = requestAnimationFrame(loop);
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, [loop]);

  const startSimulation = useCallback(() => {
    setPhase('running');
    haptic('success');
  }, []);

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
      stack: [[0, 0]],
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
      style={{ height: 'calc(100dvh - 112px)', minHeight: 400 }}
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