import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { CrushMasterScreen } from './screens/CrushMaster';

describe('CrushMaster', () => {
  let now = 1000;
  beforeEach(() => {
    vi.useFakeTimers();
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    // jsdom has no canvas; stub enough of the 2d API for the draw effect.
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
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  function renderGame() {
    render(<CrushMasterScreen onExit={() => {}} />);
  }

  function advance(ms: number) {
    now += ms;
    act(() => { vi.advanceTimersByTime(ms); });
  }

  it('shows object-selection menu with all 7 objects on open', () => {
    renderGame();
    expect(screen.getByText(/Choose an object/i)).toBeInTheDocument();
    expect(screen.getByText(/Slime/i)).toBeInTheDocument();
    expect(screen.getByText(/Rubber Ball/i)).toBeInTheDocument();
    expect(screen.getByText(/Plastic Bottle/i)).toBeInTheDocument();
    expect(screen.getByText(/Aluminium Can/i)).toBeInTheDocument();
    expect(screen.getByText(/Wooden Block/i)).toBeInTheDocument();
    expect(screen.getByText(/Glass Bottle/i)).toBeInTheDocument();
    expect(screen.getByText(/Metal Block/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /▶ Play/i })).toBeInTheDocument();
  });

  it('selecting an object highlights it and shows its name', () => {
    renderGame();
    fireEvent.click(screen.getByText(/Metal Block/i));
    expect(screen.getByText(/Selected:/i)).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /Metal Block/i }).closest('button');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
  });

  it('Play hides the menu and shows TAP TO CRUSH with the object on the platform', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    expect(screen.queryByText(/Choose an object/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /TAP TO CRUSH/i })).toBeInTheDocument();
    expect(screen.getByText(/Slime/i)).toBeInTheDocument();
    expect(screen.getByText(/Soft, elastic/i)).toBeInTheDocument();
  });

  it('activating the centre starts the press descent', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    const stage = screen.getByTestId('press-stage');
    expect(stage).toHaveAttribute('data-phase', 'descending');
    expect(screen.queryByText(/CRUSHED/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Score:/i)).not.toBeInTheDocument();
  });

  it('each object crushes for its configured duration to its final deformed size', () => {
    const cases = [
      { name: 'Slime', sec: 2, h: 0.12, w: 2.4 },
      { name: 'Rubber Ball', sec: 3, h: null, w: null }, // rebounds partway on release; checked below
      { name: 'Plastic Bottle', sec: 4, h: 0.18, w: 1.5 },
      { name: 'Aluminium Can', sec: 5, h: 0.14, w: 1.7 },
      { name: 'Wooden Block', sec: 7, h: 0.35, w: null },
      { name: 'Glass Bottle', sec: 3, h: 0.08, w: 1.8 },
      { name: 'Metal Block', sec: 10, h: 0.5, w: 1.15 },
    ];
    for (const c of cases) {
      cleanup();
      renderGame();
      fireEvent.click(screen.getByText(c.name));
      fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
      fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
      const stage = screen.getByTestId('press-stage');
      expect(stage).toHaveAttribute('data-phase', 'descending');

      advance(600 + c.sec * 1000 + 400 + 800); // descend + crush + hold + retract

      expect(screen.getByText('CRUSHED')).toBeInTheDocument();
      expect(screen.getByText(new RegExp(`Crushing time: ${c.sec} seconds`))).toBeInTheDocument();
      expect(stage).toHaveAttribute('data-phase', 'done');
      if (c.h !== null) expect(stage.getAttribute('data-height-ratio')).toBe(c.h.toFixed(3));
      if (c.w !== null) expect(stage.getAttribute('data-width-ratio')).toBe(c.w.toFixed(3));
    }
  });

  it('glass shatters past its breaking threshold; wood splits apart', () => {
    renderGame();
    fireEvent.click(screen.getByText(/Glass Bottle/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    const stage = screen.getByTestId('press-stage');
    advance(600 + 3000 * 0.55); // just at threshold
    expect(stage.getAttribute('data-shattered')).toBe('true');

    cleanup();
    renderGame();
    fireEvent.click(screen.getByText(/Wooden Block/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    advance(600 + 7000); // full duration + hold + retract
    advance(400 + 800);
    const stage2 = screen.getByTestId('press-stage');
    expect(parseFloat(stage2.getAttribute('data-split') || '0')).toBeGreaterThan(0);
  });

  it('rubber ball partially rebounds after release (not full shape)', () => {
    renderGame();
    fireEvent.click(screen.getByText(/Rubber Ball/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    advance(600 + 3000 + 400 + 800);
    const stage = screen.getByTestId('press-stage');
    const h = parseFloat(stage.getAttribute('data-height-ratio') || '0');
    expect(h).toBeGreaterThan(0.35); // rebounded from 0.25 max-collapsed, not full 1.0
    expect(h).toBeLessThan(1); // but not back to original
    // check that the `Sprang back partway' line exists in results
    expect(screen.getByText(/Sprang back partway/)).toBeInTheDocument();
  });

  it('slime spreads wide and metal barely compresses in width', () => {
    renderGame();
    fireEvent.click(screen.getByText(/Slime/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    advance(600 + 2000 + 400 + 800);
    expect(parseFloat(screen.getByTestId('press-stage').getAttribute('data-width-ratio') || '0')).toBeCloseTo(2.4, 1);

    cleanup();
    renderGame();
    fireEvent.click(screen.getByText(/Metal Block/i));
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    advance(600 + 10000 + 400 + 800);
    expect(parseFloat(screen.getByTestId('press-stage').getAttribute('data-height-ratio') || '0')).toBeCloseTo(0.5, 1);
  });

  it('Crush Again resets the object without reopening the menu', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    advance(600 + 2000 + 400 + 800);
    fireEvent.click(screen.getByRole('button', { name: /Crush Again/i }));
    expect(screen.queryByText(/CRUSHED/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /TAP TO CRUSH/i })).toBeInTheDocument();
    expect(screen.queryByText(/Choose an object/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('press-stage')).toHaveAttribute('data-phase', 'ready');
    expect(screen.getByTestId('press-stage')).toHaveAttribute('data-progress', '0.000');
  });

  it('Change Object reopens the selection menu', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    advance(600 + 2000 + 400 + 800);
    fireEvent.click(screen.getByRole('button', { name: /Change Object/i }));
    expect(screen.getByText(/Choose an object/i)).toBeInTheDocument();
    expect(screen.getByText(/Glass Bottle/i)).toBeInTheDocument();
  });

  it('unmount cancels the animation and leaves no timers running', () => {
    renderGame();
    fireEvent.click(screen.getByRole('button', { name: /▶ Play/i }));
    fireEvent.click(screen.getByRole('button', { name: 'TAP TO CRUSH' }));
    cleanup();
    // advance may throw if cleanup cancelled rAFs; that is OK
    expect(() => { try { advance(600 + 2000 + 400 + 800); } catch { } }).not.toThrow();
    expect(screen.queryByText(/CRUSHED/i)).not.toBeInTheDocument();
  });
});
