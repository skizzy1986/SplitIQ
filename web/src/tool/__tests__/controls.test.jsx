import { useLayoutEffect } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TimeControls, {
  PhasePills,
  readoutText,
  valueText,
} from '../components/TimeControls.jsx';
import { PhasesPane } from '../components/GuidePanes.jsx';
import CameraControls, { cameraKey } from '../components/CameraControls.jsx';
import ViewOptions from '../components/ViewOptions.jsx';
import { reloadPage } from '../utils/reloadPage.js';

vi.mock('../utils/reloadPage.js', () => ({ reloadPage: vi.fn() }));
import SceneError from '../components/SceneError.jsx';
import {
  useAnatomyViewState,
  viewReducer,
} from '../hooks/useAnatomyViewState.js';
import { PHASES } from '../../squat/constants/phases.js';
import { SQUAT_MOVEMENT } from '../../movements/squat/movement.js';
import { REP_TIMELINE } from '../timeline/rep.js';

// Moved to the movement's copy in 5d (D10); same strings.
const WAITING_TEXT = SQUAT_MOVEMENT.copy.repWaiting;
const CAMERA_WAITING = SQUAT_MOVEMENT.copy.cameraWaiting;
const LAYERS_WAITING = SQUAT_MOVEMENT.copy.layersWaiting;
const SCENE_ERROR_MESSAGES = SQUAT_MOVEMENT.copy.sceneError;

const REP = JSON.parse(
  readFileSync(
    join(process.cwd(), 'src/squat/assets/squat-manifest.json'),
    'utf8'
  )
).meta.rep;
const LAST = REP.s.length - 1;

// The real hook behind the real controls, so keyboard → state → readout is
// exercised end to end. `probe.view` exposes the hook's value to assertions.
const probe = {};
function Harness({ rep = REP, link }) {
  const view = useAnatomyViewState(rep, link, SQUAT_MOVEMENT, REP_TIMELINE);
  useLayoutEffect(() => {
    probe.view = view;
  });
  return <TimeControls movement={SQUAT_MOVEMENT} view={view} />;
}

const slider = () => screen.getByRole('slider', { name: 'Rep time' });
const readout = () => screen.getByTestId('depth-readout').textContent;
const chips = () =>
  within(screen.getByRole('group', { name: 'Jump to phase' }));
const playButton = () => screen.getByRole('button', { name: /^(Play|Pause)$/ });

const START = '0.00 s · Setup and brace · 0% depth · lowering — modelled';
const END = '3.68 s · Lockout · 0% depth · drive — modelled';

describe('TimeControls', () => {
  it('AC1: starts at 0.00 s and ends at 3.68 s, and the two read differently', () => {
    render(<Harness />);
    expect(readout()).toBe(START);
    fireEvent.keyDown(slider(), { key: 'End' });
    expect(readout()).toBe(END);
    expect(START).not.toBe(END);
    expect(readoutText(probe.view, SQUAT_MOVEMENT)).toBe(END);
  });

  it('AC2: is a rep-time slider in seconds with a full aria-valuetext', () => {
    render(<Harness />);
    expect(slider()).toHaveAttribute('min', '0');
    expect(slider()).toHaveAttribute('max', '3.68');
    expect(slider()).toHaveAttribute('step', '0.02');
    expect(slider()).toHaveValue('0.00');
    fireEvent.change(slider(), { target: { value: '2.44' } });
    expect(slider()).toHaveAttribute(
      'aria-valuetext',
      'Drive, 2.44 s, 89% depth, modelled'
    );
    expect(slider().getAttribute('aria-valuetext')).toBe(
      valueText(probe.view, SQUAT_MOVEMENT)
    );
  });

  it('AC3: there is no depth slider, and the drive never reads as lowering', () => {
    // One click per frame of the drive. userEvent's click sequence on every
    // frame depends on the machine keeping up with the test timeout when the
    // suite runs in parallel (#635). fireEvent still presses the button.
    render(<Harness />);
    expect(screen.queryByRole('slider', { name: 'Depth' })).toBeNull();
    act(() => probe.view.setFrame(REP.s.indexOf(Math.max(...REP.s))));
    let prev = probe.view.pct;
    const fwd = screen.getByRole('button', { name: 'Step forward' });
    while (probe.view.frame < LAST) {
      fireEvent.click(fwd);
      expect(probe.view.pct).toBeLessThanOrEqual(prev);
      expect(readout()).not.toMatch(/lowering/);
      prev = probe.view.pct;
    }
    expect(readout()).toBe(END);
    fireEvent.click(screen.getByRole('button', { name: 'Step back' }));
    expect(slider()).toHaveValue('3.66');
  });

  it('AC4: the pressed chip always names the frame’s phase, and chips land on band starts', () => {
    // getAllByRole rebuilds the accessibility tree. Once per frame, that
    // times out under a parallel run (#635). The pressed chip is the same
    // element either query returns.
    render(<Harness />);
    const group = screen.getByRole('group', { name: 'Jump to phase' });
    for (let f = 0; f <= LAST; f++) {
      act(() => probe.view.setFrame(f));
      const pressed = group.querySelectorAll('[aria-pressed="true"]');
      expect(pressed).toHaveLength(1);
      expect(slider().getAttribute('aria-valuetext')).toMatch(
        new RegExp(`^${pressed[0].textContent}, `)
      );
    }
    const starts = ['0.00', '0.58', '2.02', '2.32', '3.14'];
    for (const p of PHASES) {
      fireEvent.click(chips().getByRole('button', { name: p.name }));
      expect(slider()).toHaveValue(starts[p.index]);
      expect(chips().getByRole('button', { name: p.name })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    }
  });

  it('AC5: direction is a readout, not a control', () => {
    render(<Harness />);
    expect(screen.queryByRole('radiogroup', { name: 'Direction' })).toBeNull();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(readout()).toMatch(/lowering|drive/);
  });

  it('pins PageUp/PageDown to ±5 frames and Home/End to the ends', () => {
    render(<Harness />);
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    expect(slider()).toHaveValue('0.10');
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    fireEvent.keyDown(slider(), { key: 'PageDown' });
    expect(slider()).toHaveValue('0.10');
    fireEvent.keyDown(slider(), { key: 'End' });
    expect(slider()).toHaveValue('3.68');
    fireEvent.keyDown(slider(), { key: 'PageUp' });
    expect(slider()).toHaveValue('3.68');
    fireEvent.keyDown(slider(), { key: 'Home' });
    expect(slider()).toHaveValue('0.00');
    fireEvent.keyDown(slider(), { key: 'PageDown' });
    expect(slider()).toHaveValue('0.00');
    fireEvent.keyDown(slider(), { key: 'a' });
    expect(slider()).toHaveValue('0.00');
  });

  // R11 (criterion 8) replaces R8's "seeds once": the view follows each new
  // link arrival, and only arrivals — a re-render with other values is not one.
  it('applies each arrival, not each render, and snaps the time to a frame', () => {
    const link = (arrival, t, hide = null, heat = false) => ({
      arrival,
      t,
      hide,
      heat,
    });
    const { rerender } = render(<Harness link={link(0, 2.45)} />);
    expect(slider()).toHaveValue('2.46');
    expect(probe.view.moved).toBe(false);
    rerender(<Harness link={link(0, 1, ['skeleton'], true)} />);
    expect(slider()).toHaveValue('2.46');
    expect(probe.view.layers.skeleton).toBe(true);
    rerender(<Harness link={link(1, 1, ['skeleton'], true)} />);
    expect(slider()).toHaveValue('1.00');
    expect(probe.view).toMatchObject({
      layers: { muscles: true, skeleton: false },
      heatmap: true,
      moved: false,
      playing: false,
    });
    // An arrival without t lands on frame 0, and resets what it omits.
    rerender(<Harness link={link(2, null)} />);
    expect(slider()).toHaveValue('0.00');
    expect(probe.view.layers).toEqual({ muscles: true, skeleton: true });
    expect(probe.view.heatmap).toBe(false);
  });

  it('starts with the link’s layers and heatmap, before the rep has loaded', () => {
    const { result, rerender } = renderHook(
      ({ rep }) =>
        useAnatomyViewState(
          rep,
          {
            arrival: 0,
            t: 1,
            hide: ['muscles'],
            heat: true,
          },
          SQUAT_MOVEMENT,
          REP_TIMELINE
        ),
      { initialProps: { rep: null } }
    );
    expect(result.current).toMatchObject({
      ready: false,
      layers: { muscles: false, skeleton: true },
      heatmap: true,
    });
    rerender({ rep: REP });
    expect(result.current.frame).toBe(50);
  });

  it('a link arriving during playback stops it on the new time', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <Harness link={{ arrival: 0, t: null, hide: null, heat: false }} />
    );
    await user.click(playButton());
    expect(probe.view.playing).toBe(true);
    rerender(
      <Harness link={{ arrival: 1, t: 2.44, hide: null, heat: false }} />
    );
    expect(probe.view).toMatchObject({ playing: false, moved: false });
    expect(slider()).toHaveValue('2.44');
  });

  describe('playback', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('plays one frame per dt, pauses, and holds', () => {
      render(<Harness />);
      expect(playButton()).toHaveTextContent('Play');
      expect(screen.getByTestId('depth-readout')).toHaveAttribute(
        'aria-live',
        'polite'
      );
      fireEvent.click(playButton());
      expect(playButton()).toHaveTextContent('Pause');
      expect(screen.getByTestId('depth-readout')).toHaveAttribute(
        'aria-live',
        'off'
      );
      act(() => vi.advanceTimersByTime(200));
      expect(slider()).toHaveValue('0.20');
      fireEvent.click(playButton());
      expect(playButton()).toHaveTextContent('Play');
      act(() => vi.advanceTimersByTime(200));
      expect(slider()).toHaveValue('0.20');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('stops at the end without looping, and restarts from the end at 0', () => {
      render(<Harness />);
      fireEvent.click(playButton());
      act(() => vi.advanceTimersByTime(5000));
      expect(slider()).toHaveValue('3.68');
      expect(playButton()).toHaveTextContent('Play');
      expect(vi.getTimerCount()).toBe(0);
      act(() => vi.advanceTimersByTime(1000));
      expect(slider()).toHaveValue('3.68');
      fireEvent.click(playButton());
      expect(slider()).toHaveValue('0.00');
      act(() => vi.advanceTimersByTime(40));
      expect(slider()).toHaveValue('0.04');
    });

    it('a scrub or a chip during play pauses it', () => {
      render(<Harness />);
      fireEvent.click(playButton());
      act(() => vi.advanceTimersByTime(100));
      fireEvent.change(slider(), { target: { value: '1.00' } });
      expect(playButton()).toHaveTextContent('Play');
      fireEvent.click(playButton());
      fireEvent.click(chips().getByRole('button', { name: 'Bottom' }));
      expect(playButton()).toHaveTextContent('Play');
      act(() => vi.advanceTimersByTime(200));
      expect(slider()).toHaveValue('2.02');
    });

    it('keeps to elapsed time when ticks arrive late, and waits when early', () => {
      // vi.setSystemTime moves Date but not the faked performance.now, so the
      // monotonic clock is skewed directly.
      const realNow = window.performance.now.bind(window.performance);
      let skew = 0;
      const spy = vi
        .spyOn(window.performance, 'now')
        .mockImplementation(() => realNow() + skew);
      render(<Harness />);
      fireEvent.click(playButton());
      // A slow frame: 100 ms pass before the next tick can run.
      skew = 100;
      act(() => vi.advanceTimersByTime(20));
      expect(slider()).toHaveValue('0.12');
      // A clock that has not reached the next frame yet: no tick.
      skew = 50;
      act(() => vi.advanceTimersByTime(20));
      expect(slider()).toHaveValue('0.12');
      spy.mockRestore();
    });

    it('never autoplays, and leaves no timer behind on unmount', () => {
      const { unmount } = render(<Harness />);
      act(() => vi.advanceTimersByTime(5000));
      expect(slider()).toHaveValue('0.00');
      fireEvent.click(playButton());
      expect(vi.getTimerCount()).toBe(1);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it('AC10: keeps its frame, disabled with a reason, until the rep is known', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness rep={null} />);
    expect(slider()).toBeDisabled();
    expect(slider()).toHaveAccessibleDescription(WAITING_TEXT);
    expect(slider()).toHaveAttribute('aria-valuetext', WAITING_TEXT);
    expect(readout()).toBe(WAITING_TEXT);
    for (const name of ['Step back', 'Play', 'Step forward']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    const all = chips().getAllByRole('button');
    expect(all).toHaveLength(5);
    for (const c of all) {
      expect(c).toBeDisabled();
      expect(c).toHaveAttribute('aria-pressed', 'false');
    }
    // A disabled control ignores the keys it would otherwise pin, and the
    // hook's actions are no-ops with no rep to index.
    fireEvent.keyDown(slider(), { key: 'End' });
    await user.click(screen.getByRole('button', { name: 'Step forward' }));
    act(() => {
      probe.view.setFrame(10);
      probe.view.setTime(1);
      probe.view.step(1);
      probe.view.jumpToPhase(2);
      probe.view.play();
      probe.view.pause();
    });
    expect(probe.view.playing).toBe(false);
    expect(probe.view.moved).toBe(false);

    rerender(<Harness rep={REP} />);
    expect(slider()).toBeEnabled();
    expect(slider()).toHaveValue('0.00');
    expect(slider()).not.toHaveAttribute('aria-describedby');
    expect(readout()).toBe(START);
    expect(screen.getByRole('button', { name: 'Step forward' })).toBeEnabled();
  });

  it('stays disabled, without throwing, on a rep it cannot index', () => {
    render(<Harness rep={{ ...REP, ph: REP.ph.slice(1) }} />);
    expect(slider()).toBeDisabled();
    expect(readout()).toBe(WAITING_TEXT);
  });
});

describe('viewReducer', () => {
  const s0 = {
    frame: 3,
    playing: false,
    moved: false,
    layers: { muscles: true, skeleton: true },
    heatmap: false,
  };
  const playing = { ...s0, playing: true };
  const starts = [0, 29, 101, 116, 157];

  it('returns the same state for actions it cannot apply', () => {
    expect(viewReducer(s0, { type: 'nope' }, REP_TIMELINE)).toBe(s0);
    expect(
      viewReducer(s0, { type: 'phase', code: 9, starts }, REP_TIMELINE)
    ).toBe(s0);
    expect(viewReducer(s0, { type: 'phase', code: 1 }, REP_TIMELINE)).toBe(s0);
    expect(viewReducer(s0, { type: 'pause' }, REP_TIMELINE)).toBe(s0);
    expect(viewReducer(s0, { type: 'tick', last: LAST }, REP_TIMELINE)).toBe(
      s0
    );
    expect(
      viewReducer(s0, { type: 'layer', name: 'body', on: true }, REP_TIMELINE)
    ).toBe(s0);
  });

  it('clamps frames and steps', () => {
    expect(
      viewReducer(s0, { type: 'frame', frame: 999, last: LAST }, REP_TIMELINE)
        .frame
    ).toBe(LAST);
    expect(
      viewReducer(s0, { type: 'frame', frame: -3, last: LAST }, REP_TIMELINE)
        .frame
    ).toBe(0);
    expect(
      viewReducer(s0, { type: 'step', delta: -9, last: LAST }, REP_TIMELINE)
        .frame
    ).toBe(0);
    expect(
      viewReducer(s0, { type: 'link', frame: 999, last: LAST }, REP_TIMELINE)
        .frame
    ).toBe(LAST);
    // A link with no frame keeps the frame it has.
    expect(viewReducer(s0, { type: 'link' }, REP_TIMELINE).frame).toBe(3);
  });

  it('stops the tick on the last frame', () => {
    expect(
      viewReducer(
        { ...playing, frame: LAST - 1 },
        { type: 'tick', last: LAST },
        REP_TIMELINE
      )
    ).toMatchObject({ frame: LAST, playing: false });
    expect(
      viewReducer(playing, { type: 'tick', last: LAST }, REP_TIMELINE)
    ).toMatchObject({
      frame: 4,
      playing: true,
    });
    expect(
      viewReducer(playing, { type: 'tick', delta: 6, last: LAST }, REP_TIMELINE)
    ).toMatchObject({ frame: 9, playing: true });
    expect(
      viewReducer(
        playing,
        { type: 'tick', delta: 999, last: LAST },
        REP_TIMELINE
      )
    ).toMatchObject({ frame: LAST, playing: false });
  });

  it('marks user moves, but not a link', () => {
    expect(
      viewReducer(
        { ...playing, moved: true },
        {
          type: 'link',
          frame: 5,
          last: LAST,
          layers: { muscles: false, skeleton: true },
          heatmap: true,
        },
        REP_TIMELINE
      )
    ).toEqual({
      frame: 5,
      playing: false,
      moved: false,
      layers: { muscles: false, skeleton: true },
      heatmap: true,
    });
    for (const a of [
      { type: 'frame', frame: 5, last: LAST },
      { type: 'step', delta: 1, last: LAST },
      { type: 'play', last: LAST },
      { type: 'phase', code: 2, starts },
    ]) {
      expect(viewReducer(s0, a, REP_TIMELINE).moved).toBe(true);
    }
    expect(viewReducer(playing, { type: 'pause' }, REP_TIMELINE)).toMatchObject(
      {
        playing: false,
        moved: true,
      }
    );
  });

  it('toggles layers and the heatmap', () => {
    expect(
      viewReducer(
        s0,
        { type: 'layer', name: 'skeleton', on: false },
        REP_TIMELINE
      ).layers
    ).toEqual({ muscles: true, skeleton: false });
    expect(
      viewReducer(s0, { type: 'heatmap', on: 1 }, REP_TIMELINE).heatmap
    ).toBe(true);
  });

  it('derives depth, phase and direction from the rep', () => {
    const { result } = renderHook(() =>
      useAnatomyViewState(REP, undefined, SQUAT_MOVEMENT, REP_TIMELINE)
    );
    act(() => result.current.setFrame(122));
    expect(result.current).toMatchObject({
      ready: true,
      frames: 185,
      s: REP.s[122],
      pct: 89,
      phaseCode: 3,
      phase: 'Drive',
      direction: 'drive',
    });
    expect(result.current.t).toBeCloseTo(2.44, 10);
  });

  it('gives the half of the rep as an index and as the config’s word', () => {
    const { result } = renderHook(() =>
      useAnatomyViewState(REP, undefined, SQUAT_MOVEMENT, REP_TIMELINE)
    );
    act(() => result.current.setFrame(109));
    expect(result.current).toMatchObject({ series: 0, direction: 'lowering' });
    act(() => result.current.setFrame(110));
    expect(result.current).toMatchObject({ series: 1, direction: 'drive' });
  });

  it('starts on the first half before the data loads', () => {
    const { result } = renderHook(() =>
      useAnatomyViewState(null, undefined, SQUAT_MOVEMENT, REP_TIMELINE)
    );
    expect(result.current).toMatchObject({
      ready: false,
      phase: null,
      series: 0,
      direction: 'lowering',
    });
  });

  // #442: the phases and the two halves come from the movement config, so
  // the hook reads a movement that is not the squat.
  it('reads a two-phase movement with its own words', () => {
    const movement = {
      phases: [{ name: 'Pull' }, { name: 'Return' }],
      timeline: { directions: ['pulling', 'returning'] },
      layers: SQUAT_MOVEMENT.layers,
    };
    const rep = { dt: 0.1, s: [0, 0.5, 1, 0.4, 0], ph: [0, 0, 0, 1, 1] };
    const { result } = renderHook(() =>
      useAnatomyViewState(rep, undefined, movement, REP_TIMELINE)
    );
    expect(result.current).toMatchObject({
      ready: true,
      frames: 5,
      phase: 'Pull',
      series: 0,
      direction: 'pulling',
    });
    act(() => result.current.setFrame(3));
    expect(result.current).toMatchObject({
      phaseCode: 1,
      phase: 'Return',
      series: 1,
      direction: 'returning',
    });
    // The squat's five codes would not fit this rep, and the other way round.
    const { result: squat } = renderHook(() =>
      useAnatomyViewState(rep, undefined, SQUAT_MOVEMENT, REP_TIMELINE)
    );
    expect(squat.current.ready).toBe(false);
  });

  // #758: which layers a movement has, and what each starts as, come from
  // its config; a link's hide list still turns any of them off.
  it("starts each of the config's layers at its default, less any the link hides", () => {
    const movement = {
      ...SQUAT_MOVEMENT,
      layers: {
        available: ['muscles', 'skeleton', 'skin', 'clothes'],
        defaults: { muscles: true, skeleton: true, skin: false, clothes: true },
        hashKey: 'hide',
      },
    };
    const { result } = renderHook(() =>
      useAnatomyViewState(null, undefined, movement, REP_TIMELINE)
    );
    expect(result.current.layers).toEqual({
      muscles: true,
      skeleton: true,
      skin: false,
      clothes: true,
    });
    const { result: hidden } = renderHook(() =>
      useAnatomyViewState(
        null,
        { arrival: 0, t: null, hide: ['clothes', 'muscles'], heat: false },
        movement,
        REP_TIMELINE
      )
    );
    expect(hidden.current.layers).toEqual({
      muscles: false,
      skeleton: true,
      skin: false,
      clothes: false,
    });
  });
});

// #442: the chip grid is derived from the phase count, not written for five.
describe('PhasePills', () => {
  const phasesOf = (count) =>
    Array.from({ length: count }, (_, i) => ({
      index: i,
      id: `p${i}`,
      name: `Phase ${i + 1}`,
    }));
  const viewAt = (phaseCode) => ({
    ready: true,
    phaseCode,
    jumpToPhase: vi.fn(),
  });
  const group = () => screen.getByRole('group', { name: 'Jump to phase' });
  const spans = () =>
    within(group())
      .getAllByRole('button')
      .map((chip) => chip.style.gridColumn);
  // The strings handed to React, exactly: jsdom rewrites `0` as `0px` when a
  // style is read back from the DOM. PhasePills has no hooks, so it can be
  // called as a function.
  const styles = (props) => {
    const element = PhasePills({ movement: SQUAT_MOVEMENT, ...props });
    return {
      columns: element.props.style.gridTemplateColumns,
      spans: element.props.children.map((chip) => chip.props.style.gridColumn),
    };
  };

  it('lays the squat’s five out as it always has: 3 + 3 over 2 + 2 + 2', () => {
    const five = ['span 3', 'span 3', 'span 2', 'span 2', 'span 2'];
    expect(styles({ view: viewAt(0) })).toEqual({
      columns: 'repeat(6, minmax(0, 1fr))',
      spans: five,
    });
    render(<PhasePills movement={SQUAT_MOVEMENT} view={viewAt(0)} />);
    expect(group().style.gridTemplateColumns).toBe(
      'repeat(6, minmax(0px, 1fr))'
    );
    expect(spans()).toEqual(five);
    expect(
      within(group())
        .getAllByRole('button')
        .map((chip) => chip.textContent)
    ).toEqual(PHASES.map((p) => p.name));
  });

  it.each([
    [2, 2, [1, 1]],
    [3, 3, [1, 1, 1]],
    [4, 4, [2, 2, 2, 2]],
    [6, 9, [3, 3, 3, 3, 3, 3]],
    [7, 12, [4, 4, 4, 3, 3, 3, 3]],
  ])('lays out %i phases over %i columns', (count, columns, each) => {
    const phases = phasesOf(count);
    expect(styles({ view: viewAt(1), phases })).toEqual({
      columns: `repeat(${columns}, minmax(0, 1fr))`,
      spans: each.map((n) => `span ${n}`),
    });
    render(
      <PhasePills movement={SQUAT_MOVEMENT} view={viewAt(1)} phases={phases} />
    );
    expect(group().style.gridTemplateColumns).toBe(
      `repeat(${columns}, minmax(0px, 1fr))`
    );
    expect(spans()).toEqual(each.map((n) => `span ${n}`));
    // Each row is filled exactly: its chips' spans add up to the columns.
    const top = count > 3 ? Math.floor(count / 2) : count;
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    expect(sum(each.slice(0, top))).toBe(columns);
    if (count > 3) expect(sum(each.slice(top))).toBe(columns);
  });

  it('presses the chip of the phase the frame is in, and jumps by code', () => {
    const view = viewAt(1);
    render(
      <PhasePills movement={SQUAT_MOVEMENT} view={view} phases={phasesOf(2)} />
    );
    const chipsNow = within(group()).getAllByRole('button');
    expect(chipsNow.map((c) => c.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
    ]);
    fireEvent.click(chipsNow[0]);
    expect(view.jumpToPhase).toHaveBeenCalledWith(0);
  });
});

describe('PhasesPane', () => {
  it('lists the movement’s phases, or the ones it is given', () => {
    const { unmount } = render(
      <PhasesPane movement={SQUAT_MOVEMENT} kv={{}} wide />
    );
    expect(screen.getAllByRole('article')).toHaveLength(PHASES.length);
    unmount();
    render(
      <PhasesPane
        movement={SQUAT_MOVEMENT}
        kv={{}}
        wide={false}
        phases={PHASES.slice(0, 2)}
      />
    );
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    ).toEqual(['01Setup and brace', '02Lowering (eccentric)']);
  });
});

describe('CameraControls', () => {
  const makeCamera = () => ({
    reset: vi.fn(),
    preset: vi.fn(),
    orbit: vi.fn(),
    zoom: vi.fn(),
  });

  it('is a labelled, focusable group with a visible key legend', () => {
    render(<CameraControls movement={SQUAT_MOVEMENT} camera={makeCamera()} />);
    const group = screen.getByRole('group', { name: 'Camera controls' });
    expect(group).toHaveAttribute('tabindex', '0');
    expect(group).toHaveAccessibleDescription('Arrows rotate · + / − zoom');
  });

  it('maps arrows to 15° orbits and +/− to zoom', () => {
    const camera = makeCamera();
    render(<CameraControls movement={SQUAT_MOVEMENT} camera={camera} />);
    const group = screen.getByRole('group', { name: 'Camera controls' });
    const step = (15 * Math.PI) / 180;
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(camera.orbit).toHaveBeenLastCalledWith(-step, 0);
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(camera.orbit).toHaveBeenLastCalledWith(step, 0);
    fireEvent.keyDown(group, { key: 'ArrowUp' });
    expect(camera.orbit).toHaveBeenLastCalledWith(0, -step);
    fireEvent.keyDown(group, { key: 'ArrowDown' });
    expect(camera.orbit).toHaveBeenLastCalledWith(0, step);
    for (const k of ['+', '=']) fireEvent.keyDown(group, { key: k });
    for (const k of ['-', '_']) fireEvent.keyDown(group, { key: k });
    expect(camera.zoom.mock.calls.map(([f]) => f < 1)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    fireEvent.keyDown(group, { key: 'x' });
    expect(camera.orbit).toHaveBeenCalledTimes(4);
    expect(cameraKey('Tab')).toBeNull();
  });

  it('wires every button', async () => {
    const user = userEvent.setup();
    const camera = makeCamera();
    render(<CameraControls movement={SQUAT_MOVEMENT} camera={camera} />);
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(camera.reset).toHaveBeenCalled();
    for (const [name, id] of [
      ['Front (anterior) view', 'front'],
      ['Back (posterior) view', 'back'],
      ['Left side (lateral) view', 'left'],
      ['Right side (lateral) view', 'right'],
    ]) {
      await user.click(screen.getByRole('button', { name }));
      expect(camera.preset).toHaveBeenLastCalledWith(id);
    }
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(camera.zoom).toHaveBeenCalledTimes(2);
  });

  // jsdom has no layout, so this checks only the declared style contract.
  // The rendered 44 × 44 px boxes are measured in e2e (smallTargets).
  it('declares the 44 px minimum on every button (style contract)', () => {
    render(<CameraControls movement={SQUAT_MOVEMENT} camera={makeCamera()} />);
    for (const b of screen.getAllByRole('button')) {
      expect(b.style.minHeight).toBe('44px');
      expect(b.style.minWidth).toBe('44px');
    }
  });
});

describe('CameraControls before the scene is ready', () => {
  it('is present but disabled, out of the tab order, and says why', () => {
    const camera = {
      reset: vi.fn(),
      preset: vi.fn(),
      orbit: vi.fn(),
      zoom: vi.fn(),
    };
    const { rerender } = render(
      <CameraControls movement={SQUAT_MOVEMENT} camera={camera} disabled />
    );
    const group = screen.getByRole('group', { name: 'Camera controls' });
    expect(group).toHaveAttribute('aria-disabled', 'true');
    expect(group).toHaveAttribute('tabindex', '-1');
    expect(group).toHaveAccessibleDescription(
      `Arrows rotate · + / − zoom ${CAMERA_WAITING}`
    );
    for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled();
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    fireEvent.keyDown(group, { key: '+' });
    expect(camera.orbit).not.toHaveBeenCalled();
    expect(camera.zoom).not.toHaveBeenCalled();

    rerender(<CameraControls movement={SQUAT_MOVEMENT} camera={camera} />);
    expect(group).not.toHaveAttribute('aria-disabled');
    expect(group).toHaveAttribute('tabindex', '0');
    expect(group).toHaveAccessibleDescription('Arrows rotate · + / − zoom');
    for (const b of screen.getAllByRole('button')) expect(b).toBeEnabled();
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(camera.orbit).toHaveBeenCalledTimes(1);
  });
});

describe('ViewOptions', () => {
  it('is present but disabled, with a reason, before the scene is ready', async () => {
    const user = userEvent.setup();
    const onLayer = vi.fn();
    const layers = { muscles: true, skeleton: true };
    const { rerender } = render(
      <ViewOptions
        movement={SQUAT_MOVEMENT}
        layers={layers}
        onLayer={onLayer}
        disabled
      />
    );
    const muscles = screen.getByRole('switch', { name: 'Muscles' });
    expect(muscles).toBeDisabled();
    expect(
      screen.getByRole('group', { name: 'Show' })
    ).toHaveAccessibleDescription(LAYERS_WAITING);
    await user.click(muscles);
    expect(onLayer).not.toHaveBeenCalled();
    rerender(
      <ViewOptions
        movement={SQUAT_MOVEMENT}
        layers={layers}
        onLayer={onLayer}
      />
    );
    expect(muscles).toBeEnabled();
    await user.click(muscles);
    expect(onLayer).toHaveBeenCalledWith('muscles', false);
  });

  it('offers muscles and skeleton as switches, not body', async () => {
    const user = userEvent.setup();
    const onLayer = vi.fn();
    render(
      <ViewOptions
        movement={SQUAT_MOVEMENT}
        layers={{ muscles: true, skeleton: false }}
        onLayer={onLayer}
      />
    );
    const muscles = screen.getByRole('switch', { name: 'Muscles' });
    expect(muscles).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Skeleton' })).not.toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Body' })).toBeNull();
    await user.click(muscles);
    expect(onLayer).toHaveBeenCalledWith('muscles', false);
  });
});

describe('ViewOptions reads the movement config', () => {
  // A config unlike the squat's: one layer gone, one the squat does not offer,
  // and names of its own. The switches must follow it, not a list of theirs.
  // It also names a layer it does not offer (muscles), so a switch list read
  // from the names rather than layers.available shows up as a Muscles switch.
  const OTHER = {
    ...SQUAT_MOVEMENT,
    layers: { ...SQUAT_MOVEMENT.layers, available: ['skeleton', 'body'] },
    copy: {
      ...SQUAT_MOVEMENT.copy,
      layerNames: {
        skeleton: 'Bones',
        body: 'Clothed figure',
        muscles: 'Muscles',
      },
      // Its own heatmap name too, so a switch label typed into ViewOptions
      // shows up (#898).
      heatmapSwitch: 'Effort colours',
    },
  };

  it('offers exactly the layers and names the config gives, then the heatmap', async () => {
    const user = userEvent.setup();
    const onLayer = vi.fn();
    render(
      <ViewOptions
        movement={OTHER}
        layers={{ skeleton: true, body: false }}
        onLayer={onLayer}
      />
    );
    const labels = screen
      .getAllByRole('switch')
      .map((s) => s.closest('label').textContent);
    expect(labels).toEqual(['Bones', 'Clothed figure', 'Effort colours']);
    expect(screen.getByRole('switch', { name: 'Bones' })).toBeChecked();
    expect(
      screen.getByRole('switch', { name: 'Clothed figure' })
    ).not.toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Muscles' })).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Clothed figure' }));
    expect(onLayer).toHaveBeenCalledWith('body', true);
  });
});

describe('SceneError', () => {
  afterEach(() => {
    delete window.navigator.onLine;
  });

  it.each([
    ['contextlost', SCENE_ERROR_MESSAGES.contextlost, 'Restart 3D view'],
    ['build', SCENE_ERROR_MESSAGES.build, 'Retry'],
  ])('%s explains itself and retries in place', async (kind, text, label) => {
    reloadPage.mockClear();
    const onRetry = vi.fn();
    render(
      <SceneError movement={SQUAT_MOVEMENT} kind={kind} onRetry={onRetry} />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    await userEvent.click(screen.getByRole('button', { name: label }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('a failed import offers a page reload, not an in-place retry', async () => {
    reloadPage.mockClear();
    const onRetry = vi.fn();
    render(
      <SceneError movement={SQUAT_MOVEMENT} kind="load" onRetry={onRetry} />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      SCENE_ERROR_MESSAGES.load
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Reload page' }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('says a load failure offline needs a connection', () => {
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });
    render(
      <SceneError movement={SQUAT_MOVEMENT} kind="load" onRetry={() => {}} />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      SCENE_ERROR_MESSAGES.offline
    );
  });
});
