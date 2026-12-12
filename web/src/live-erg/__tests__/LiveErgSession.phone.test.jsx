import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@lingui/core';
import { messages as viewsEn } from '../../locales/views/en.po';
import { messages as viewsEs } from '../../locales/views/es.po';

vi.mock('../../supabaseClient.js', () => ({ supabase: {} }));

import { LiveErgSessionView } from '../LiveErgSession.jsx';
import { LIVE_ERG_WORKOUT_KEY } from '../liveErgFlag.js';

// #881 on the live screen: an interval plan with the PM5 in Just Row
// (working state 1, never a rest). The phone advances the intervals, times
// the rest on its own clock and shows progress within the interval.
const ROW = 1;

function memory(plan) {
  const m = new Map([[LIVE_ERG_WORKOUT_KEY, JSON.stringify(plan)]]);
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function sample(elapsedTime, distance, workoutState = ROW) {
  return {
    elapsedTime,
    distance,
    workoutState,
    rowingState: 1,
    strokeRate: 20,
    pace500: 13000,
    watts: 150,
  };
}

const restPlan = {
  type: 'int',
  ints: [
    { work: 500, unit: 'm', rest: 60, watts: 150, rate: 20 },
    { work: 500, unit: 'm', rest: 0, watts: 160, rate: 22 },
  ],
};

// Renders the screen and returns a function that feeds it the next sample.
function feeder(plan, props = {}, wrap = (x) => x) {
  const storage = memory(plan);
  const view = (metrics) =>
    wrap(
      <LiveErgSessionView
        storage={storage}
        status="rowing"
        metrics={metrics}
        {...props}
      />
    );
  const r = render(view(null));
  const feed = (metrics) => r.rerender(view(metrics));
  feed.unmount = r.unmount;
  return feed;
}

function spanish() {
  i18n.load('es', { ...viewsEn, ...viewsEs });
  i18n.activate('es');
}

const onePieceForLive = {
  type: 'int',
  ints: [
    { work: 300, unit: 'm', rest: 60, watts: 150, rate: 20 },
    { work: 300, unit: 'm', rest: 0, watts: 160, rate: 22 },
  ],
};

const phase = () =>
  screen.getByTestId('live-erg-session').getAttribute('data-phase');

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('LiveErgSessionView with the PM5 in Just Row (#881)', () => {
  it('counts a phone rest down and starts the next interval at zero', () => {
    const feed = feeder(restPlan);
    feed(sample(0, 0));
    feed(sample(120, 480));
    expect(screen.getByText('480 of 500 m')).toBeInTheDocument();
    feed(sample(125, 520));
    expect(phase()).toBe('rest');
    expect(screen.getByText('Rest 1:00')).toBeInTheDocument();
    expect(
      screen.getByText('Rest · next: Interval 2 · 160 W · 22 spm')
    ).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByText('Rest 1:00')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('Rest 0:59')).toBeInTheDocument();
    // Strokes in the rest neither end it nor count toward interval 2.
    feed(sample(150, 600));
    expect(phase()).toBe('rest');
    act(() => vi.advanceTimersByTime(58_000));
    expect(screen.getByText('Rest 0:01')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(phase()).toBe('work');
    expect(
      screen.getByText(/^Interval 2 · Rate 22 spm target/)
    ).toBeInTheDocument();
    // Between zero and the first sample the interval shows nothing rowed.
    expect(screen.getByText('0 of 500 m')).toBeInTheDocument();
    // The first sample after the rest starts interval 2; strokes in the rest
    // (up to 600 m) and since (to 680 m) count for nothing.
    feed(sample(170, 680));
    expect(screen.getByText('0 of 500 m')).toBeInTheDocument();
    feed(sample(190, 760));
    expect(screen.getByText('80 of 500 m')).toBeInTheDocument();
  });

  it('runs the rest timer only for a phone rest, and stops it on unmount', () => {
    const storage = memory(restPlan);
    const view = (metrics) => (
      <LiveErgSessionView storage={storage} status="rowing" metrics={metrics} />
    );
    // A programmed PM5 (states 5 then 3) times its own rest: no phone timer.
    const pm5 = render(view(sample(0, 0, 5)));
    pm5.rerender(view(sample(120, 500, 5)));
    pm5.rerender(view(sample(121, 500, 3)));
    expect(phase()).toBe('rest');
    expect(screen.queryByText(/^Rest \d/)).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    pm5.unmount();

    const phone = render(view(sample(0, 0)));
    phone.rerender(view(sample(125, 520)));
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    phone.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('advances once per sample and counts once per second under StrictMode', () => {
    const feed = feeder(restPlan, {}, (x) => <StrictMode>{x}</StrictMode>);
    feed(sample(0, 0));
    feed(sample(125, 520));
    expect(phase()).toBe('rest');
    expect(
      screen.getByText('Rest · next: Interval 2 · 160 W · 22 spm')
    ).toBeInTheDocument();
    // A re-render with the same sample does not advance again.
    feed(sample(125, 520));
    // One pending start, and no second timer from the double render.
    expect(vi.getTimerCount()).toBe(1);
    act(() => vi.advanceTimersByTime(0));
    // Exactly one interval ticks the rest, with no leaked duplicate.
    expect(vi.getTimerCount()).toBe(1);
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText('Rest 0:57')).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(1);
    act(() => vi.advanceTimersByTime(57_000));
    expect(phase()).toBe('work');
    expect(vi.getTimerCount()).toBe(0);
    expect(
      screen.getByText(/^Interval 2 · Rate 22 spm target/)
    ).toBeInTheDocument();
  });

  it('leaves no timer behind when unmounted in a phone rest under StrictMode', () => {
    const feed = feeder(restPlan, {}, (x) => <StrictMode>{x}</StrictMode>);
    feed(sample(0, 0));
    feed(sample(125, 520));
    act(() => vi.advanceTimersByTime(0));
    expect(vi.getTimerCount()).toBe(1);
    feed.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('hands a phone rest to the PM5 when it reports a rest state, and stops the phone timer', () => {
    const feed = feeder(restPlan);
    feed(sample(0, 0));
    feed(sample(125, 520));
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('Rest 0:59')).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(1);
    // A programmed PM5 after all: it times its own rest from here.
    feed(sample(126, 520, 3));
    expect(phase()).toBe('rest');
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByTestId('interval-progress')).not.toBeInTheDocument();
    expect(
      screen.getByText('Rest · next: Interval 2 · 160 W · 22 spm')
    ).toBeInTheDocument();
    // The phone's clock no longer ends the rest; the PM5's work state does.
    act(() => vi.advanceTimersByTime(120_000));
    expect(phase()).toBe('rest');
    feed(sample(190, 520, 5));
    expect(phase()).toBe('work');
    expect(
      screen.getByText(/^Interval 2 · Rate 22 spm target/)
    ).toBeInTheDocument();
  });

  it('keeps the progress figures out of the polite live region, but not the rest and done lines', () => {
    const feed = feeder(onePieceForLive);
    feed(sample(0, 0));
    feed(sample(40, 160));
    const live = (el) => el.closest('[aria-live]')?.getAttribute('aria-live');
    const work = screen.getByTestId('interval-progress');
    expect(live(work)).toBe('off');
    expect(live(screen.getByTestId('interval-progress-figure'))).toBe('off');
    // The bar still says where the rower is.
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '53.3');
    expect(bar).toHaveAttribute('aria-valuetext', '140 m left');
    // The band verdict sits in the polite region, as before.
    expect(live(screen.getByTestId('live-erg-band'))).toBe('polite');
    feed(sample(80, 320));
    expect(live(screen.getByText('Rest 1:00'))).toBe('off');
    expect(
      live(screen.getByText('Rest · next: Interval 2 · 160 W · 22 spm'))
    ).toBe('polite');
    act(() => vi.advanceTimersByTime(0));
    act(() => vi.advanceTimersByTime(60_000));
    feed(sample(90, 330));
    feed(sample(180, 640));
    expect(live(screen.getByText('Piece done'))).toBe('polite');
  });

  it('shows only the done figure on an interval the PM5 runs', () => {
    const feed = feeder(restPlan);
    feed(sample(0, 0, 5));
    feed(sample(60, 240, 5));
    expect(phase()).toBe('work');
    expect(screen.getByTestId('interval-progress-figure')).toHaveTextContent(
      /^240 m$/
    );
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(/left$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ of 500 m/)).not.toBeInTheDocument();
  });

  it('goes straight on after a 0:00 rest, with the bar reset', () => {
    const feed = feeder({
      type: 'int',
      ints: [
        { work: 1000, unit: 'm', rest: 0, watts: 150, rate: 20 },
        { work: 1000, unit: 'm', rest: 0, watts: 160, rate: 22 },
      ],
    });
    feed(sample(0, 0));
    feed(sample(240, 990));
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '99'
    );
    feed(sample(245, 1010));
    expect(phase()).toBe('work');
    expect(screen.getByText('10 of 1,000 m')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '1'
    );
    expect(
      screen.getByText(/^Interval 2 · Rate 22 spm target/)
    ).toBeInTheDocument();
  });

  it('says the piece is done after the last interval, and End piece still saves once', () => {
    const onEnd = vi.fn();
    const feed = feeder(
      {
        type: 'int',
        ints: [{ work: 300, unit: 's', rest: 0, watts: 150, rate: 20 }],
      },
      { onEnd }
    );
    feed(sample(0, 0));
    feed(sample(300, 1100));
    expect(phase()).toBe('done');
    expect(screen.getByText('Piece done')).toBeInTheDocument();
    expect(screen.queryByTestId('interval-progress')).not.toBeInTheDocument();
    // Cooling down adds nothing and does not leave done.
    feed(sample(400, 1400));
    expect(phase()).toBe('done');
    expect(onEnd).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'End piece' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  const onePiece = {
    type: 'int',
    ints: [
      { work: 300, unit: 'm', rest: 60, watts: 150, rate: 20 },
      { work: 300, unit: 'm', rest: 0, watts: 160, rate: 22 },
    ],
  };
  it('uses plain words for the rest and done lines in plain mode', () => {
    const feed = feeder(onePiece, { termsMode: 'plain' });
    feed(sample(0, 0));
    feed(sample(80, 320));
    expect(
      screen.getByText('Rest · next: Interval 2 · 160 W · 22 strokes/min')
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(0));
    act(() => vi.advanceTimersByTime(60_000));
    feed(sample(90, 330));
    feed(sample(180, 640));
    expect(phase()).toBe('done');
    expect(screen.getByText('Workout done')).toBeInTheDocument();
    expect(screen.queryByText('Piece done')).not.toBeInTheDocument();
  });

  it('reads the rest, progress and done lines in Spanish', () => {
    spanish();
    const feed = feeder(onePiece);
    feed(sample(0, 0));
    feed(sample(80, 320));
    expect(
      screen.getByText('Descanso · siguiente: intervalo 2 · 160 W · 22 spm')
    ).toBeInTheDocument();
    expect(screen.getByText('Descanso 1:00')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(0));
    act(() => vi.advanceTimersByTime(60_000));
    feed(sample(90, 330));
    feed(sample(150, 530));
    expect(screen.getByText('200 de 300 m')).toBeInTheDocument();
    expect(screen.getByText('Quedan 100 m')).toBeInTheDocument();
    feed(sample(180, 640));
    expect(screen.getByText('Pieza terminada')).toBeInTheDocument();
  });

  it('reads the plain words and the time left in Spanish', () => {
    spanish();
    const plain = feeder(onePiece, { termsMode: 'plain' });
    plain(sample(0, 0));
    plain(sample(80, 320));
    expect(
      screen.getByText(
        'Descanso · siguiente: intervalo 2 · 160 W · 22 paladas/min'
      )
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(0));
    act(() => vi.advanceTimersByTime(60_000));
    plain(sample(90, 330));
    plain(sample(180, 640));
    expect(screen.getByText('Entrenamiento terminado')).toBeInTheDocument();
    plain.unmount();

    const timed = feeder({
      type: 'int',
      ints: [{ work: 1200, unit: 's', rest: 0, watts: 150, rate: 18 }],
    });
    timed(sample(0, 0));
    timed(sample(28, 110));
    expect(screen.getByText('0:28 de 20:00')).toBeInTheDocument();
    expect(screen.getByText('Quedan 19:32')).toBeInTheDocument();
  });

  it('shows 0:28 of 20:00 on a 20-minute interval', () => {
    const feed = feeder({
      type: 'int',
      ints: [{ work: 1200, unit: 's', rest: 0, watts: 150, rate: 18 }],
    });
    feed(sample(0, 0));
    feed(sample(28, 110));
    expect(screen.getByText('0:28 of 20:00')).toBeInTheDocument();
    expect(screen.getByText('19:32 left')).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: 'Interval progress' });
    expect(Number(bar.getAttribute('aria-valuenow'))).toBeCloseTo(2.3, 1);
    // Same type scale as the watts figure as rendered on this screen.
    const wattsFigure = screen.getByText('150 W');
    const figure = screen.getByTestId('interval-progress-figure');
    expect(wattsFigure.style.fontSize).not.toBe('');
    expect(figure.style.fontSize).toBe(wattsFigure.style.fontSize);
    expect(figure.style.fontWeight).toBe(wattsFigure.style.fontWeight);
    expect(figure.style.fontFamily).toBe(wattsFigure.style.fontFamily);
  });

  it('shows 312 of 1,000 m on a 1,000 m interval', () => {
    const feed = feeder({
      type: 'int',
      ints: [{ work: 1000, unit: 'm', rest: 0, watts: 150, rate: 18 }],
    });
    feed(sample(0, 0));
    feed(sample(80, 312));
    expect(screen.getByText('312 of 1,000 m')).toBeInTheDocument();
    expect(screen.getByText('688 m left')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '31.2'
    );
  });
});
