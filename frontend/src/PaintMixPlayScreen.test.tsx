import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PaintMixPlayScreen } from './screens/PaintMixPlayScreen';
import { api } from './api';
import { getColorName, mixColors } from './colorMixing';
import type { WebAppContext } from './telegram';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    api: { cancel: vi.fn() },
  };
});

const mockedApi = vi.mocked(api, true);
const ctx = { initData: 'test', isDevMock: false } as WebAppContext;

const DURATIONS = {
  pour1: 1600,
  pour2: 1600,
  stir: 3400,
  blend: 1800,
  reveal: 1100,
};

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Chained phase timers need a React flush between each step. */
function advancePhases(...steps: number[]) {
  for (const step of steps) advance(step);
}

function finishMixing() {
  advancePhases(
    DURATIONS.pour1,
    DURATIONS.pour2,
    DURATIONS.stir,
    DURATIONS.blend,
  );
}

async function renderStudio(onExit = () => {}) {
  const utils = render(
    <PaintMixPlayScreen ctx={ctx} sessionId="sid-1" onExit={onExit} />,
  );
  await act(async () => {});
  return utils;
}

function pick(name: string, slot: 1 | 2) {
  fireEvent.click(screen.getByRole('button', { name: `${name} for Paint ${slot}` }));
}

function selectPair(name1 = 'Red', name2 = 'Blue') {
  pick(name1, 1);
  fireEvent.click(screen.getByRole('button', { name: /Paint 2 container/ }));
  pick(name2, 2);
}

beforeEach(() => {
  vi.useFakeTimers();
  mockedApi.cancel.mockResolvedValue({ session_id: 'sid-1', status: 'abandoned' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('PaintMixPlayScreen', () => {
  it('starts empty with MIX disabled and both vessels shown', async () => {
    await renderStudio();
    expect(screen.getByText('Paint Mix')).toBeInTheDocument();
    expect(screen.getByTestId('paint-jar-1')).toHaveAttribute('data-color', 'none');
    expect(screen.getByTestId('paint-jar-2')).toHaveAttribute('data-color', 'none');
    expect(screen.getAllByText('Empty')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Mix colours' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Choose two colours');
  });

  it('selects each paint independently and enables MIX only when both are set', async () => {
    await renderStudio();
    pick('Red', 1);
    expect(screen.getByTestId('paint-jar-1')).toHaveAttribute('data-color', '#D84315');
    expect(screen.getByTestId('paint-jar-2')).toHaveAttribute('data-color', 'none');
    expect(screen.getByRole('button', { name: 'Mix colours' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Paint 2 container/ }));
    pick('Blue', 2);
    expect(screen.getByTestId('paint-jar-1')).toHaveAttribute('data-color', '#D84315');
    expect(screen.getByTestId('paint-jar-2')).toHaveAttribute('data-color', '#1E88E5');
    expect(screen.getByRole('button', { name: 'Mix colours' })).not.toBeDisabled();

    // The palette targets the selected slot: Paint 1 is untouched by this.
    fireEvent.click(screen.getByRole('button', { name: /Paint 1 container/ }));
    pick('White', 1);
    expect(screen.getByTestId('paint-jar-1')).toHaveAttribute('data-color', '#FFFFFF');
    expect(screen.getByTestId('paint-jar-2')).toHaveAttribute('data-color', '#1E88E5');
  });

  it('allows the same colour in both containers', async () => {
    await renderStudio();
    selectPair('Green', 'Green');
    expect(screen.getByTestId('paint-jar-1')).toHaveAttribute('data-color', '#43A047');
    expect(screen.getByTestId('paint-jar-2')).toHaveAttribute('data-color', '#43A047');
    expect(screen.getByRole('button', { name: 'Mix colours' })).not.toBeDisabled();
  });

  it('runs the full pour → mix → blend → reveal sequence', async () => {
    await renderStudio();
    selectPair('Red', 'Blue');
    const mix = screen.getByRole('button', { name: 'Mix colours' });
    fireEvent.click(mix);

    expect(screen.getByRole('status')).toHaveTextContent('Pouring Paint 1');
    expect(screen.getByTestId('pour-stream-1')).toBeInTheDocument();
    expect(screen.queryByTestId('pour-stream-2')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mix colours' })).toBeDisabled();

    advance(DURATIONS.pour1);
    expect(screen.getByRole('status')).toHaveTextContent('Pouring Paint 2');
    expect(screen.queryByTestId('pour-stream-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('pour-stream-2')).toBeInTheDocument();

    advance(DURATIONS.pour2);
    expect(screen.getByRole('status')).toHaveTextContent('Blending the colours…');

    // Advance through the mixing phase (2400ms) to transition to reveal.
    // The mixing-stick remains visible during both mixing and reveal phases.
    advance(DURATIONS.stir);
    // After mixing completes, we're in the reveal phase.
    expect(screen.getByRole('status')).toHaveTextContent('Here is your new colour.');

    // The result panel is now visible (showResult is true when phase is 'reveal').
    const expected = mixColors('#D84315', '#1E88E5');
    expect(screen.getByTestId('mixed-swatch')).toHaveStyle({ background: expected });
    expect(screen.getByText('Your mixed colour')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mix again' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New colours' })).toBeInTheDocument();

    // Advance through the reveal phase (1100ms) to completed.
    advance(DURATIONS.reveal);
    expect(screen.getByRole('status')).toHaveTextContent('Mix again');
  });

  it('steps through intermediate colours while stirring and lands on the exact mix', async () => {
    await renderStudio();
    selectPair('Red', 'Blue');
    fireEvent.click(screen.getByRole('button', { name: 'Mix colours' }));
    advancePhases(DURATIONS.pour1, DURATIONS.pour2);

    expect(screen.getByRole('status')).toHaveTextContent('Blending the colours');
    expect(screen.getByTestId('mixing-stick')).toBeInTheDocument();

    const expected = mixColors('#D84315', '#1E88E5');
    const stages = [0, 1, 2, 3].map((i) => screen.getByTestId(`palette-stage-${i}`).getAttribute('fill'));
    // More than one in-between colour is shown, and none is already the final.
    expect(new Set(stages).size).toBeGreaterThan(1);
    expect(stages).not.toContain(expected);
    // The settling layer is the exact colourMixing result.
    expect(screen.getByTestId('palette-mixed')).toHaveAttribute('fill', expected);

    advance(DURATIONS.stir);
    // Reveal: colour named at the vessel, no blur/dim over the background.
    expect(screen.getByTestId('mixed-colour-name')).toHaveTextContent(getColorName(expected) ?? '');
    expect(document.querySelector('.backdrop-blur-sm')).toBeNull();
    expect(screen.queryByTestId('mixed-hex')).not.toBeInTheDocument();
  });

  it('copies the final colour name and confirms it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await renderStudio();
    selectPair('Yellow', 'Blue');
    fireEvent.click(screen.getByRole('button', { name: 'Mix colours' }));
    finishMixing();

    const colourName = screen.getByText('Your mixed colour').nextElementSibling?.textContent ?? '';
    // colour name is in the h2 after 'Your mixed colour' paragraph
    fireEvent.click(screen.getByRole('button', { name: 'Copy colour name' }));
    await act(async () => {});

    expect(writeText).toHaveBeenCalledWith(colourName);
    expect(screen.getByRole('button', { name: 'Copy colour name' })).toHaveTextContent('Copied!');
    expect(screen.queryByText('Hex copied to clipboard.')).not.toBeInTheDocument();

    // Feedback auto-clears after the confirmation window.
    advance(1800);
    expect(screen.getByRole('button', { name: 'Copy colour name' })).toHaveTextContent('Copy');
  });

  it('survives a blocked clipboard without breaking the screen', async () => {
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    await renderStudio();
    selectPair('Red', 'Yellow');
    fireEvent.click(screen.getByRole('button', { name: 'Mix colours' }));
    finishMixing();
    fireEvent.click(screen.getByRole('button', { name: 'Copy colour name' }));
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('Copy blocked');
    expect(screen.getByRole('button', { name: 'Mix again' })).toBeInTheDocument();
  });

  it('replays the same colours without stale state', async () => {
    await renderStudio();
    selectPair('Red', 'Yellow');
    fireEvent.click(screen.getByRole('button', { name: 'Mix colours' }));
    finishMixing();
    advance(DURATIONS.reveal);

    fireEvent.click(screen.getByRole('button', { name: 'Mix again' }));
    // Mix again resets to idle state; user must select colours again
    expect(screen.getByRole('status')).toHaveTextContent('Choose two colours, then mix.');
    expect(screen.queryByTestId('mixed-hex')).not.toBeInTheDocument();
    // Paint colours persist since we only reset the animation phase
    expect(screen.getByTestId('paint-jar-1')).toHaveAttribute('data-color', '#D84315');
    expect(screen.getByTestId('paint-jar-2')).toHaveAttribute('data-color', '#FDD835');
  });

  it('resets colours and palette on New colours', async () => {
    await renderStudio();
    selectPair('Purple', 'Orange');
    fireEvent.click(screen.getByRole('button', { name: 'Mix colours' }));
    finishMixing();

    fireEvent.click(screen.getByRole('button', { name: 'New colours' }));
    expect(screen.getByTestId('paint-jar-1')).toHaveAttribute('data-color', 'none');
    expect(screen.getByTestId('paint-jar-2')).toHaveAttribute('data-color', 'none');
    expect(screen.queryByTestId('mixed-hex')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mix colours' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Choose two colours');
  });

  it('cancels the session and exits', async () => {
    const onExit = vi.fn();
    await renderStudio(onExit);
    fireEvent.click(screen.getByRole('button', { name: /Exit/ }));
    expect(mockedApi.cancel).toHaveBeenCalledWith('test', 'sid-1');
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('cleans up timers when unmounted mid-animation', async () => {
    const { unmount } = await renderStudio();
    selectPair('Red', 'Blue');
    fireEvent.click(screen.getByRole('button', { name: 'Mix colours' }));
    advance(300);
    unmount();
    // Any stale timer must be a no-op: no throw, no state update.
    advance(20000);
    expect(screen.queryByTestId('paint-mix-screen')).not.toBeInTheDocument();
  });

  it('ignores rapid MIX presses while animating', async () => {
    await renderStudio();
    selectPair('Red', 'Blue');
    const mix = screen.getByRole('button', { name: 'Mix colours' });
    fireEvent.click(mix);
    fireEvent.click(mix);
    fireEvent.click(mix);
    expect(screen.getByRole('status')).toHaveTextContent('Pouring Paint 1');
    advance(DURATIONS.pour1);
    expect(screen.getByRole('status')).toHaveTextContent('Pouring Paint 2');
  });
});