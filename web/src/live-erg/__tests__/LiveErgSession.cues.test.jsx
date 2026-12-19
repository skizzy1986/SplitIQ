import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';

// Voice cues (#785) on the v10 live screen: the triggers run on each new
// sample, the mute button shows only when the cues are on, and with either
// beta switch off nothing runs at all.
const playIntent = vi.hoisted(() => vi.fn(() => Promise.resolve('started')));
const warmVoice = vi.hoisted(() => vi.fn());
const muteState = vi.hoisted(() => ({ muted: false, listeners: new Set() }));
const player = vi.hoisted(() => ({
  hasScriptActivity: () => false,
  cancelScript: () => {},
  setMuted: (v) => {
    muteState.muted = v;
    muteState.listeners.forEach((fn) => fn());
  },
  isMuted: () => muteState.muted,
  subscribe: (fn) => {
    muteState.listeners.add(fn);
    return () => muteState.listeners.delete(fn);
  },
}));
vi.mock('../../supabaseClient.js', () => ({ supabase: {} }));
const getCueRuntime = vi.hoisted(() => vi.fn(() => ({ player })));
vi.mock('../../services/cueRuntime.js', () => ({
  playIntent,
  warmVoice,
  warmScriptClips: vi.fn(),
  playScriptIntent: vi.fn(() => Promise.resolve('started')),
  playStoryTail: vi.fn(() => Promise.resolve('started')),
  playLifecycle: vi.fn(() => Promise.resolve('started')),
  getCueRuntime,
}));

import { LiveErgSessionView } from '../LiveErgSession.jsx';
import { LIVE_ERG_FLAG_KEY } from '../liveErgFlag.js';
import { CUES_ENABLED_KEY, CUES_VOICE_KEY } from '../../utils/cueSettings.js';
import { useWorkoutCues } from '../../hooks/useWorkoutCues.js';
import { createWorkout } from '../intervalModel.js';
import { createSplitTracker, trackSample } from '../pm5Splits.js';

function memory(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

const plan = {
  type: 'int',
  ints: [
    { work: 1000, unit: 'm', rest: 120, watts: 210, rate: 24 },
    { work: 1000, unit: 'm', rest: 0, watts: 185, rate: 22 },
  ],
  reps: 2,
};
const savedPlan = { 'splitiq.liveErg.workout': JSON.stringify(plan) };
const on = {
  [LIVE_ERG_FLAG_KEY]: 'v10',
  [CUES_ENABLED_KEY]: '1',
  [CUES_VOICE_KEY]: 'encouraging',
  ...savedPlan,
};

function sample(elapsedTime, distance, workoutState) {
  return {
    elapsedTime,
    distance,
    workoutState,
    rowingState: 1,
    strokeRate: 24,
    pace500: 12000,
    watts: 210,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  muteState.muted = false;
  muteState.listeners.clear();
});

describe('LiveErgSessionView voice cues', () => {
  it('says start on the first work sample, in the chosen voice', () => {
    const storage = memory(on);
    const { rerender } = render(
      <LiveErgSessionView storage={storage} metrics={sample(0, 0, 0)} />
    );
    expect(playIntent).not.toHaveBeenCalled();
    expect(warmVoice).toHaveBeenCalledWith('encouraging', 210);
    rerender(
      <LiveErgSessionView storage={storage} metrics={sample(1, 3, 5)} />
    );
    expect(playIntent).toHaveBeenCalledTimes(1);
    expect(playIntent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'go', line: 'start', priority: 0 }),
      'encouraging'
    );
  });

  it('does not run the same sample twice when the plan changes', () => {
    // The effect re-runs on a new plan object with the same sample. Run
    // again 9 s later, that sample would pass the 8 s target delay and
    // announce the target, so a second call means it was run twice.
    const now = vi.spyOn(globalThis.performance, 'now').mockReturnValue(0);
    try {
      const storage = memory(on);
      const workout = createWorkout({ type: 'int', ints: plan.ints });
      const m = sample(1, 3, 5);
      const tracker = trackSample(createSplitTracker(), m, workout);
      const { rerender } = renderHook((props) => useWorkoutCues(props), {
        initialProps: { metrics: m, tracker, workout, storage },
      });
      expect(playIntent).toHaveBeenCalledTimes(1);
      expect(playIntent.mock.calls[0][0]).toMatchObject({ event: 'go' });
      now.mockReturnValue(9000);
      rerender({ metrics: m, tracker, workout: { ...workout }, storage });
      expect(playIntent).toHaveBeenCalledTimes(1);
      // A new sample at 9 s does announce it, so the rerun above was the
      // only thing kept quiet.
      const next = sample(10, 40, 5);
      rerender({
        metrics: next,
        tracker: trackSample(tracker, next, workout),
        workout,
        storage,
      });
      expect(playIntent.mock.calls.map((c) => c[0].event)).toEqual([
        'go',
        'target',
      ]);
    } finally {
      now.mockRestore();
    }
  });

  it('does nothing with the cues off, or with the live-screen switch off', () => {
    for (const seed of [
      { ...savedPlan, [LIVE_ERG_FLAG_KEY]: 'v10' },
      { ...savedPlan, [CUES_ENABLED_KEY]: '1' },
    ]) {
      const storage = memory(seed);
      render(
        <LiveErgSessionView storage={storage} metrics={sample(1, 3, 5)} />
      );
      expect(screen.queryByTestId('cue-mute')).not.toBeInTheDocument();
    }
    expect(playIntent).not.toHaveBeenCalled();
    expect(warmVoice).not.toHaveBeenCalled();
    // The mute button does not make the player, or listen to it, when off.
    expect(getCueRuntime).not.toHaveBeenCalled();
  });

  it('mutes and unmutes from the live screen', () => {
    render(
      <LiveErgSessionView storage={memory(on)} metrics={sample(0, 0, 0)} />
    );
    const button = screen.getByTestId('cue-mute');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toHaveAccessibleName('Mute voice cues');
    fireEvent.click(button);
    expect(muteState.muted).toBe(true);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveAccessibleName('Unmute voice cues');
    fireEvent.click(button);
    expect(muteState.muted).toBe(false);
  });
  it('shows live story caption on the live screen and suppresses reactive half/lastmin/rate/go/rest/finish during a story', async () => {
    const { clearBeatSession, selectBeatSession, setBeatCaption } =
      await import('../../services/beatSessionState.js');
    const { EP01_ID, EP01_MANIFEST, buildEp01Workout } =
      await import('../../stories/ep01Dry.js');
    const workout = buildEp01Workout(200);
    const storage = memory({
      ...on,
      'splitiq.liveErg.workout': JSON.stringify(workout),
    });
    selectBeatSession(EP01_ID, null, EP01_MANIFEST);
    setBeatCaption('Your flywheel has lodged a formal complaint.');

    const { rerender } = render(
      <LiveErgSessionView
        storage={storage}
        status="rowing"
        metrics={{
          elapsedTime: 1,
          distance: 5,
          workoutState: 1,
          rowingState: 1,
          strokeRate: 19,
          strokeRateElapsedTime: 1,
          pace500: 12000,
          watts: 150,
        }}
      />
    );
    expect(screen.getByTestId('story-caption')).toHaveTextContent(
      'Your flywheel has lodged a formal complaint.'
    );
    playIntent.mockClear();

    rerender(
      <LiveErgSessionView
        storage={storage}
        status="rowing"
        metrics={{
          elapsedTime: 361,
          distance: 1500,
          workoutState: 1,
          rowingState: 1,
          strokeRate: 24,
          strokeRateElapsedTime: 361,
          pace500: 12000,
          watts: 150,
        }}
      />
    );
    const events = playIntent.mock.calls.map(([intent]) => intent.event);
    expect(events).not.toContain('half');
    expect(events).not.toContain('lastmin');
    expect(events).not.toContain('rate');
    expect(events).not.toContain('go');
    expect(events).not.toContain('rest');
    await act(async () => {});
    expect(events).not.toContain('finish');
    act(() => clearBeatSession());
  });
});
