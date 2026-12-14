import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { CrushMasterScreen } from './screens/CrushMaster';

type RafCb = (t: number) => void;

// Manual clock + manual RAF queue, so the loop is deterministic in jsdom.
let now = 1000;
const rafQueue = new Map<number, RafCb>();
let nextRafId = 1;
let realRAF: typeof requestAnimationFrame;
let realCancelRAF: typeof cancelAnimationFrame;

function advance(ms: number) {
  let remaining = ms;
  while (remaining > 0) {
    const step = Math.min(50, remaining);
    now += step;
    remaining -= step;
    const cbs = [...rafQueue.values()];
    rafQueue.clear();
    if (cbs.length === 0) break;
    act(() => { cbs.forEach((cb) => cb(now)); });
  }
}

describe('CrushMaster', () => {
  beforeEach(() => {
    now = 1000;
    rafQueue.clear();
    nextRafId = 1;
    realRAF = window.requestAnimationFrame.bind(window);
    realCancelRAF = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = ((cb: RafCb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => { rafQueue.delete(id); }) as typeof cancelAnimationFrame;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    // jsdom has no canvas; stub enough of the 2d API for the draw effects.
    const grad = { addColorStop: vi.fn() };
    const stubCtx: any = new Proxy({}, {
      get: (_t, prop) => {
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => grad;
        if (prop === 'measureText') return () => ({ width: 10 });
        return typeof prop === 'string' ? vi.fn() : undefined;
      },
      set: () => true,
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(stubCtx);
  });
  afterEach(() => {
    cleanup();
    window.requestAnimationFrame = realRAF;
    window.cancelAnimationFrame = realCancelRAF;
    rafQueue.clear();
    vi.restoreAllMocks();
  });

  function renderGame() {
    render(<CrushMasterScreen onExit={() => {}} />);
  }

  function descendMs() {
    return parseInt(screen.getByTestId('press-stage').getAttribute('data-descend-ms') || '2000', 10);
  }


  function menuButton(name: RegExp | string) {
    const dialog = screen.getByRole('dialog', { name: /Select object/i });
    return within(dialog).getByRole('button', { name });
  }

  it('shows object-selection menu with all objects on open', () => {
    renderGame();
    const dialog = screen.getByRole('dialog', { name: /Select object/i });
    for (const name of [
      'Slime', 'Tennis Ball', 'Rubber Ball', 'Rubber Duck', 'Basketball',
      'Plastic Bottle', 'Plastic Toy', 'Aluminium Can', 'Soda Can',
      'Glass Bottle', 'Glass Marble', 'Wooden Block', 'Wooden Pencil',
      'Ceramic Mug', 'Cardboard Box', 'Egg', 'Sponge', 'Chocolate Bar',
      'Steel Pipe', 'Concrete Block', 'Metal Block',
    ]) {
      expect(within(dialog).getAllByText(new RegExp(name, 'i')).length).toBeGreaterThan(0);
    }
    expect(screen.getByRole('button', { name: /▶ Play/i })).toBeInTheDocument();
  });

  it('selecting an object highlights it and shows its name', () => {
    renderGame();
    fireEvent.click(menuButton(/Metal Block/i));
    expect(screen.getByText(/Selected: Metal Block/i)).toBeInTheDocument();
    expect(menuButton(/Metal Block/i)).toHaveAttribute('aria-pressed', 'true');
    expect(menuButton(/Slime/i)).toHaveAttribute('aria-pressed', 'false');
  });

  it('tapping the stage starts the press, no start button shown', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    expect(screen.queryByRole('button', { name: /TAP TO CRUSH|TAP TO ACTIVATE/i })).not.toBeInTheDocument();
    expect(screen.getByText('Slime · Soft')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    expect(screen.getByTestId('press-stage')).toHaveAttribute('data-phase', 'descending');
  });

  it('activating the centre starts the press descent', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    const stage = screen.getByTestId('press-stage');
    expect(stage).toHaveAttribute('data-phase', 'descending');
    expect(screen.queryByText(/CRUSHED/i)).not.toBeInTheDocument();
  });

  it('pressure reads zero before contact, then records after contact', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    // Still descending: plate has not reached the object.
    advance(300);
    expect(screen.getByTestId('press-stage')).toHaveAttribute('data-phase', 'descending');
    expect(screen.getByTestId('pressure-current').textContent).toContain('000.0');
    expect(screen.getByTestId('pressure-peak').textContent).toContain('000.0');
    // After contact and part-way through crushing, pressure must be recorded.
    advance(descendMs() + 700); // finish the real descent + 1 s of crushing slime
    const stage = screen.getByTestId('press-stage');
    expect(stage).toHaveAttribute('data-phase', 'crushing');
    expect(parseFloat(stage.getAttribute('data-pressure-mpa') || '0')).toBeGreaterThan(0);
    expect(parseFloat(stage.getAttribute('data-peak-mpa') || '0'))
      .toBeGreaterThanOrEqual(parseFloat(stage.getAttribute('data-pressure-mpa') || '0'));
    expect(screen.getByTestId('pressure-current').textContent).not.toContain('000.0');
  });

  it('pressure drops suddenly when glass shatters, and peak is kept', () => {
    renderGame();
    fireEvent.click(menuButton(/Glass Bottle/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    const stage = screen.getByTestId('press-stage');
    advance(descendMs() + 1500); // p = 0.5, just before the 0.55 threshold
    const peakBefore = parseFloat(stage.getAttribute('data-peak-mpa') || '0');
    expect(peakBefore).toBeGreaterThan(0);
    advance(1200); // p = 0.9, well past shatter
    const current = parseFloat(stage.getAttribute('data-pressure-mpa') || '0');
    const peak = parseFloat(stage.getAttribute('data-peak-mpa') || '0');
    expect(current).toBeLessThan(peakBefore * 0.5);
    expect(peak).toBeGreaterThanOrEqual(peakBefore);
    expect(stage.getAttribute('data-shattered')).toBe('true');
  });

  it('hard metal records much higher peak pressure than soft slime', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    advance(descendMs() + 2000 + 400 + 2000);
    const slimePeak = parseFloat(screen.getByTestId('press-stage').getAttribute('data-peak-mpa') || '0');
    expect(slimePeak).toBeGreaterThan(0);
    expect(slimePeak).toBeLessThan(20);

    cleanup();
    renderGame();
    fireEvent.click(menuButton(/Metal Block/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    advance(descendMs() + 10000 + 400 + 2000);
    const metalPeak = parseFloat(screen.getByTestId('press-stage').getAttribute('data-peak-mpa') || '0');
    expect(metalPeak).toBeGreaterThan(slimePeak * 5);
  });

  it.each([
    { name: 'Slime', sec: 2, h: 0.12, w: 2.4 },
    { name: 'Aluminium Can', sec: 5, h: 0.14, w: 1.7 },
    { name: 'Soda Can', sec: 4, h: 0.12, w: 1.85 },
    { name: 'Plastic Bottle', sec: 4, h: 0.18, w: 1.5 },
    { name: 'Plastic Toy', sec: 5, h: 0.16, w: 1.6 },
    { name: 'Glass Bottle', sec: 3, h: 0.08, w: 1.8 },
    { name: 'Glass Marble', sec: 2, h: 0.06, w: 2.0 },
    { name: 'Wooden Block', sec: 7, h: 0.35, w: 1.1 },
    { name: 'Wooden Pencil', sec: 2.5, h: 0.22, w: 1.3 },
    { name: 'Ceramic Mug', sec: 3.5, h: 0.1, w: 1.9 },
    { name: 'Cardboard Box', sec: 3, h: 0.15, w: 1.7 },
    { name: 'Egg', sec: 1.8, h: 0.08, w: 2.2 },
    { name: 'Chocolate Bar', sec: 2.5, h: 0.14, w: 1.45 },
    { name: 'Steel Pipe', sec: 9, h: 0.28, w: 1.45 },
    { name: 'Concrete Block', sec: 8, h: 0.3, w: 1.2 },
    { name: 'Metal Block', sec: 10, h: 0.5, w: 1.15 },
    // Rebounding objects: final on-screen size is the rebounded size,
    // so only the duration and peak pressure are checked here.
    { name: 'Tennis Ball', sec: 2.5, h: null, w: null },
    { name: 'Rubber Ball', sec: 3, h: null, w: null },
    { name: 'Basketball', sec: 4, h: null, w: null },
    { name: 'Rubber Duck', sec: 2.5, h: null, w: null },
    { name: 'Sponge', sec: 3, h: null, w: null },
  ])('crushes $name for its configured duration', (c) => {
    cleanup();
    renderGame();
    fireEvent.click(menuButton(new RegExp(c.name, 'i')));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    const stage = screen.getByTestId('press-stage');
    expect(stage).toHaveAttribute('data-phase', 'descending');

    advance(descendMs() + c.sec * 1000 + 400 + 2000);

    expect(screen.getByText('CRUSHED')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Crushing time: ${c.sec} seconds`))).toBeInTheDocument();
    expect(stage).toHaveAttribute('data-phase', 'done');
    if (c.h !== null) expect(stage.getAttribute('data-height-ratio')).toBe(c.h.toFixed(3));
    if (c.w !== null) expect(stage.getAttribute('data-width-ratio')).toBe(c.w.toFixed(3));
    expect(parseFloat(stage.getAttribute('data-peak-mpa') || '0')).toBeGreaterThan(0);
  });

  it('wood splits apart after cracking', () => {
    renderGame();
    fireEvent.click(menuButton(/Wooden Block/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    advance(descendMs() + 7000 + 400 + 2000);
    expect(parseFloat(screen.getByTestId('press-stage').getAttribute('data-split') || '0')).toBeGreaterThan(0);
    expect(screen.getByText(/Split into two halves/i)).toBeInTheDocument();
  });

  it('rubber ball partially rebounds after release (not full shape)', () => {
    renderGame();
    fireEvent.click(menuButton(/Rubber Ball/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    advance(descendMs() + 3000 + 400 + 2000);
    const stage = screen.getByTestId('press-stage');
    const h = parseFloat(stage.getAttribute('data-height-ratio') || '0');
    expect(h).toBeGreaterThan(0.35); // rebounded from 0.25 max-collapsed
    expect(h).toBeLessThan(1); // but not back to original
    expect(screen.getByText(/Sprang back partway/)).toBeInTheDocument();
  });

  it('results show final and peak pressure; Crush Again resets the meter to zero', () => {
    renderGame();
    fireEvent.click(menuButton(/Aluminium Can/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    advance(descendMs() + 5000 + 400 + 2000);
    expect(screen.getByText(/Final pressure:/)).toBeInTheDocument();
    expect(screen.getByText(/Crumpled flat/)).toBeInTheDocument();
    expect(parseFloat(screen.getByTestId('press-stage').getAttribute('data-peak-mpa') || '0')).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Crush Again/i }));
    expect(screen.queryByText(/CRUSHED/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /TAP TO CRUSH/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Choose an object/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('press-stage')).toHaveAttribute('data-phase', 'ready');
    expect(screen.getByTestId('press-stage')).toHaveAttribute('data-progress', '0.000');
    expect(screen.getByTestId('pressure-current').textContent).toContain('000.0');
    expect(screen.getByTestId('pressure-peak').textContent).toContain('000.0');
  });

  it('Change Object reopens the selection menu', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    advance(descendMs() + 2000 + 400 + 2000);
    fireEvent.click(screen.getByRole('button', { name: /Change Object/i }));
    expect(screen.getByText(/Choose an object/i)).toBeInTheDocument();
    expect(screen.getByText(/Glass Bottle/i)).toBeInTheDocument();
  });

  it('unmount cancels the animation; no frames run afterwards', () => {
    const { unmount } = render(<CrushMasterScreen onExit={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.pointerDown(screen.getByTestId('press-stage'));
    const dMs = descendMs();
    advance(dMs + 1000);
    unmount();
    expect(rafQueue.size).toBe(0);
    expect(() => advance(dMs + 2000 + 400 + 2000)).not.toThrow();
    expect(screen.queryByText(/CRUSHED/i)).not.toBeInTheDocument();
  });
});
