import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, act } from '@testing-library/react';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
} from '../../live-erg/liveErgFlag.js';
import { CUES_ENABLED_KEY } from '../../utils/cueSettings.js';
import {
  buildCoachedWorkout,
  coachedSessionById,
  planSignatureOf,
} from '../../coached/coachedSessions.js';
import {
  clearBeatSession,
  getBeatSession,
  hasFinishAnnounced,
  selectBeatSession,
} from '../../services/beatSessionState.js';

const runtimeMock = vi.hoisted(() => ({
  playScriptIntent: vi.fn().mockResolvedValue('started'),
  playIntent: vi.fn().mockResolvedValue('started'),
  warmVoice: vi.fn(),
  warmScriptClips: vi.fn(),
  playLifecycle: vi.fn().mockResolvedValue('started'),
  playStoryTail: vi.fn().mockResolvedValue('started'),
  cancelScript: vi.fn(),
  hasScriptActivity: vi.fn(() => false),
  detected: [],
  isMuted: vi.fn(() => false),
}));

vi.mock('../../services/cueRuntime.js', () => ({
  playScriptIntent: (...args) => runtimeMock.playScriptIntent(...args),
  playIntent: (...args) => runtimeMock.playIntent(...args),
  warmVoice: (...args) => runtimeMock.warmVoice(...args),
  warmScriptClips: (...args) => runtimeMock.warmScriptClips(...args),
  playLifecycle: (...args) => runtimeMock.playLifecycle(...args),
  playStoryTail: (...args) => runtimeMock.playStoryTail(...args),
  getCueRuntime: () => ({
    player: {
      cancelScript: runtimeMock.cancelScript,
      hasScriptActivity: runtimeMock.hasScriptActivity,
      isMuted: runtimeMock.isMuted,
      subscribe: () => () => {},
      setMuted: () => {},
    },
  }),
}));

vi.mock('../../utils/cueTriggers.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    // Hand the hook exactly the intents a test asks for, one batch per sample.
    detectCues: (state) => ({
      state: state ?? {},
      intents: runtimeMock.detected.shift() ?? [],
    }),
  };
});

vi.mock('../../supabaseClient.js', () => ({ supabase: {} }));

import { useScriptedSession } from '../useScriptedSession.js';
import { LiveErgSessionView } from '../../live-erg/LiveErgSession.jsx';
import { fireEvent, screen } from '@testing-library/react';
import { getEndReason } from '../../services/beatSessionState.js';
import { useWorkoutCues } from '../useWorkoutCues.js';
import {
  markFinishAnnounced,
  setScriptBusy,
} from '../../services/beatSessionState.js';

function Harness(props) {
  const { active } = useScriptedSession(props);
  return <div data-testid="coached-active">{String(active)}</div>;
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON);
  window.localStorage.setItem(CUES_ENABLED_KEY, '1');
  clearBeatSession();
  vi.clearAllMocks();
  runtimeMock.hasScriptActivity.mockReturnValue(false);
});

afterEach(() => {
  // Unmount before clearing the store: clearing notifies subscribers, and a
  // harness still mounted would update outside act(...).
  cleanup();
  window.localStorage.clear();
  clearBeatSession();
});

describe('useScriptedSession', () => {
  it('plays intro once connected+ready, preloads upcoming beats, and survives unmount/remount', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    const tracker = {
      phase: 'ready',
      source: 'pm5',
      intervalNo: 1,
      base: { t: 0, d: 0 },
      splits: [],
    };

    const { unmount } = render(
      <Harness
        metrics={null}
        tracker={tracker}
        workout={workout}
        status="connected"
      />
    );
    await act(async () => {});
    expect(runtimeMock.playScriptIntent).toHaveBeenCalledTimes(1);
    expect(runtimeMock.playScriptIntent.mock.calls[0][0].id).toBe(
      'steady_intro'
    );
    expect(runtimeMock.warmScriptClips).toHaveBeenCalled();

    // Unmount and remount (tab switch) -> intro is NOT replayed!
    unmount();
    render(
      <Harness
        metrics={null}
        tracker={tracker}
        workout={workout}
        status="connected"
      />
    );
    await act(async () => {});
    expect(runtimeMock.playScriptIntent).toHaveBeenCalledTimes(1);
  });

  it('disables scripted coaching when the athlete materially edits the plan', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    const tracker = {
      phase: 'ready',
      source: 'pm5',
      intervalNo: 1,
      base: { t: 0, d: 0 },
      splits: [],
    };
    const { rerender, getByTestId } = render(
      <Harness
        metrics={null}
        tracker={tracker}
        workout={workout}
        status="connected"
      />
    );
    await act(async () => {});
    expect(getByTestId('coached-active').textContent).toBe('true');

    // Athlete edits interval 1 from 720 s to 600 s
    const edited = {
      ...workout,
      ints: workout.ints.map((iv, i) => (i === 0 ? { ...iv, work: 600 } : iv)),
    };
    rerender(
      <Harness
        metrics={null}
        tracker={tracker}
        workout={edited}
        status="connected"
      />
    );
    await act(async () => {});
    expect(getByTestId('coached-active').textContent).toBe('false');
    expect(getBeatSession().sessionId).toBeNull();
    expect(runtimeMock.cancelScript).toHaveBeenCalled();
  });

  it('records plannedComplete and announces finish once on Just Row tracker done', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    const { rerender } = render(
      <Harness
        metrics={{
          elapsedTime: 2000,
          distance: 8000,
          watts: 150,
          rowingState: 1,
        }}
        tracker={{
          phase: 'work',
          source: 'phone',
          intervalNo: 3,
          base: { t: 1500, d: 6000 },
          splits: [],
        }}
        workout={workout}
        status="rowing"
      />
    );
    await act(async () => {});

    rerender(
      <Harness
        metrics={{
          elapsedTime: 2220,
          distance: 9000,
          watts: 150,
          rowingState: 1,
        }}
        tracker={{
          phase: 'done',
          source: 'phone',
          intervalNo: 4,
          base: { t: 1500, d: 6000 },
          splits: [],
        }}
        workout={workout}
        status="rowing"
      />
    );
    await act(async () => {});

    expect(getBeatSession().endReason).toBe('plannedComplete');
    expect(hasFinishAnnounced()).toBe(true);
    expect(runtimeMock.playLifecycle).toHaveBeenCalledWith(
      'finish',
      expect.any(String),
      { waitForScript: true }
    );
  });
});

function CuesHarness(props) {
  useWorkoutCues(props);
  return null;
}

const intent = (event) => ({ event, priority: 1, ttlMs: 3000, voiced: true });

describe('useWorkoutCues — coached telemetry give-way, protect and coachedGoLead', () => {
  const storage = () => window.localStorage;

  it('drops telemetry cues while a coached script beat is active, but keeps go/rest/half/lastmin', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    setScriptBusy(true);
    runtimeMock.detected.push([
      intent('zone_enter'),
      intent('rate'),
      intent('split'),
      intent('go'),
      intent('rest'),
      intent('half'),
      intent('lastmin'),
    ]);
    render(
      <CuesHarness
        metrics={{ elapsedTime: 10 }}
        tracker={{ phase: 'work', intervalNo: 1 }}
        workout={workout}
        storage={storage()}
      />
    );
    await act(async () => {});
    expect(runtimeMock.playIntent.mock.calls.map((c) => c[0].event)).toEqual([
      'go',
      'rest',
      'half',
      'lastmin',
    ]);
  });

  it('plays telemetry cues in a coached session when no script beat is active', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    runtimeMock.detected.push([intent('zone_enter'), intent('rate')]);
    render(
      <CuesHarness
        metrics={{ elapsedTime: 10 }}
        tracker={{ phase: 'work', intervalNo: 1 }}
        workout={workout}
        storage={storage()}
      />
    );
    await act(async () => {});
    expect(runtimeMock.playIntent.mock.calls.map((c) => c[0].event)).toEqual([
      'zone_enter',
      'rate',
    ]);
  });

  it('marks coached go/rest protected and go with coachedGoLead, and marks neither outside coached sessions', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    runtimeMock.detected.push([intent('go'), intent('rest'), intent('half')]);
    const coached = render(
      <CuesHarness
        metrics={{ elapsedTime: 10 }}
        tracker={{ phase: 'work', intervalNo: 2 }}
        workout={workout}
        storage={storage()}
      />
    );
    await act(async () => {});
    const [go, rest, half] = runtimeMock.playIntent.mock.calls.map((c) => c[0]);
    expect(go).toMatchObject({
      event: 'go',
      protect: true,
      coachedGoLead: true,
    });
    expect(rest).toMatchObject({ event: 'rest', protect: true });
    expect(rest.coachedGoLead).toBe(false);
    expect(half.protect).toBe(false);
    coached.unmount();

    clearBeatSession();
    runtimeMock.playIntent.mockClear();
    runtimeMock.detected.push([intent('go'), intent('rest')]);
    render(
      <CuesHarness
        metrics={{ elapsedTime: 20 }}
        tracker={{ phase: 'work', intervalNo: 2 }}
        workout={workout}
        storage={storage()}
      />
    );
    await act(async () => {});
    for (const [plain] of runtimeMock.playIntent.mock.calls) {
      expect(plain).not.toHaveProperty('protect');
      expect(plain).not.toHaveProperty('coachedGoLead');
    }
    expect(runtimeMock.playIntent).toHaveBeenCalledTimes(2);
  });
  it('does not announce finish again on plannedComplete when finish was already announced', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    markFinishAnnounced();
    const { rerender } = render(
      <Harness
        metrics={{
          elapsedTime: 2000,
          distance: 8000,
          watts: 150,
          rowingState: 1,
        }}
        tracker={{
          phase: 'work',
          source: 'phone',
          intervalNo: 3,
          base: { t: 1500, d: 6000 },
          splits: [],
        }}
        workout={workout}
        status="rowing"
      />
    );
    await act(async () => {});
    rerender(
      <Harness
        metrics={{
          elapsedTime: 2220,
          distance: 9000,
          watts: 150,
          rowingState: 1,
        }}
        tracker={{
          phase: 'done',
          source: 'phone',
          intervalNo: 4,
          base: { t: 1500, d: 6000 },
          splits: [],
        }}
        workout={workout}
        status="rowing"
      />
    );
    await act(async () => {});
    expect(getBeatSession().endReason).toBe('plannedComplete');
    expect(runtimeMock.playLifecycle).not.toHaveBeenCalled();
  });
});

describe('LiveErgSessionView — manual END in a coached session', () => {
  it('records the manual end reason, cuts the script and calls onEnd', async () => {
    const workout = buildCoachedWorkout('steady', 200);
    window.localStorage.setItem(
      'splitiq.liveErg.workout',
      JSON.stringify(workout)
    );
    selectBeatSession(
      'steady',
      planSignatureOf(workout),
      coachedSessionById('steady').manifest
    );
    const onEnd = vi.fn();
    render(
      <LiveErgSessionView
        storage={window.localStorage}
        status="rowing"
        onEnd={onEnd}
        metrics={{
          elapsedTime: 30,
          distance: 120,
          workoutState: 1,
          rowingState: 1,
          strokeRate: 19,
          pace500: 12000,
          watts: 150,
        }}
      />
    );
    await act(async () => {});
    runtimeMock.cancelScript.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'End piece' }));
    expect(getEndReason()).toBe('manual');
    expect(runtimeMock.cancelScript).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe('useScriptedSession — Story Session Episode 01 (#987)', () => {
  it('waits for planner Start before starting briefing, plays 0:40 opening tone independently, and skips leftover briefing on early stroke', async () => {
    const { EP01_ID, EP01_MANIFEST, buildEp01Workout } =
      await import('../../stories/ep01Dry.js');
    const { markPlannerStarted } =
      await import('../../services/beatSessionState.js');
    const workout = buildEp01Workout(200);
    selectBeatSession(EP01_ID, planSignatureOf(workout), EP01_MANIFEST);
    const readyTracker = {
      phase: 'ready',
      intervalNo: 0,
      base: null,
      source: 'pm5',
    };
    // Real idle PM5 before the first stroke: workoutState 0, rowingState 0.
    const idle = {
      elapsedTime: 0,
      distance: 0,
      workoutState: 0,
      rowingState: 0,
      strokeRate: 0,
      strokeRateElapsedTime: 0,
    };

    function Harness({ tracker, metrics, clock }) {
      useScriptedSession({
        metrics,
        tracker,
        workout,
        status: 'connected',
        clock,
        storage: window.localStorage,
      });
      return null;
    }

    // Idle PM5 samples before planner Start must NOT consume briefing
    const { rerender } = render(
      <Harness tracker={readyTracker} metrics={idle} clock={10000} />
    );
    await act(async () => {});
    rerender(<Harness tracker={readyTracker} metrics={idle} clock={60000} />);
    await act(async () => {});
    expect(runtimeMock.playScriptIntent).not.toHaveBeenCalled();
    expect(getBeatSession().engineState?.readyAt).toBeNull();

    // Planner Start pressed -> briefing begins at clock 60000
    act(() => {
      markPlannerStarted();
    });
    rerender(<Harness tracker={readyTracker} metrics={idle} clock={60000} />);
    await act(async () => {});
    expect(getBeatSession().engineState?.readyAt).toBe(60000);
    for (const clock of [61000, 70000, 76000, 87000, 95000]) {
      rerender(<Harness tracker={readyTracker} metrics={idle} clock={clock} />);
      await act(async () => {});
    }
    expect(runtimeMock.playScriptIntent.mock.calls.map(([i]) => i.id)).toEqual([
      'ep01_b1_summons',
      'ep01_b2_witness',
      'ep01_b3_plan',
      'ep01_b4_marks',
      'ep01_b5_ready',
    ]);

    // 40 s later with no stroke -> opening tone fires independently
    rerender(<Harness tracker={readyTracker} metrics={idle} clock={100000} />);
    await act(async () => {});
    expect(
      runtimeMock.playScriptIntent.mock.calls.map(([i]) => i.id)
    ).toContain('ep01_open_tone');
  });

  it('triggers Just Row closing sequence on verified 3rd-interval completion and blocks it when unverified', async () => {
    const { EP01_ID, EP01_MANIFEST, buildEp01Workout } =
      await import('../../stories/ep01Dry.js');
    const { markBeatConnected, markBeatDisconnected } =
      await import('../../services/beatSessionState.js');
    const workout = buildEp01Workout(200);
    selectBeatSession(EP01_ID, planSignatureOf(workout), EP01_MANIFEST);

    function Harness({ tracker, metrics }) {
      useScriptedSession({
        metrics,
        tracker,
        workout,
        status: 'rowing',
        clock: 2400000,
        storage: window.localStorage,
      });
      return null;
    }

    const work3 = {
      phase: 'work',
      intervalNo: 3,
      base: { t: 1560, d: 0 },
      source: 'phone',
    };
    const done3 = {
      phase: 'done',
      intervalNo: 3,
      base: { t: 1560, d: 0 },
      source: 'phone',
    };
    const sample = {
      elapsedTime: 2280,
      distance: 7000,
      rowingState: 1,
      strokeRate: 19,
      strokeRateElapsedTime: 2280,
    };

    const { rerender, unmount } = render(
      <Harness tracker={work3} metrics={sample} />
    );
    await act(async () => {});
    runtimeMock.playStoryTail.mockClear();
    rerender(<Harness tracker={done3} metrics={sample} />);
    await act(async () => {});
    expect(runtimeMock.playStoryTail).toHaveBeenCalledTimes(1);
    expect(runtimeMock.playLifecycle).not.toHaveBeenCalled();
    unmount();

    // Unverified completion after disconnect must NOT trigger closing sequence
    clearBeatSession();
    runtimeMock.playStoryTail.mockClear();
    selectBeatSession(EP01_ID, planSignatureOf(workout), EP01_MANIFEST);
    markBeatConnected();
    markBeatDisconnected();
    const { rerender: rerender2 } = render(
      <Harness tracker={work3} metrics={sample} />
    );
    await act(async () => {});
    rerender2(<Harness tracker={done3} metrics={sample} />);
    await act(async () => {});
    expect(runtimeMock.playStoryTail).not.toHaveBeenCalled();
  });
});

describe('useScriptedSession — Story plan-change resilience (#1000 AC 7, AC 8)', () => {
  it('never disables Story Session when toggling warm-up/cool-down or changing mid-session % CP watts', async () => {
    const base = {
      type: 'int',
      ints: [
        { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
        { work: 720, unit: 's', rest: 60, watts: 126, rate: 19 },
        { work: 720, unit: 's', rest: 0, watts: 126, rate: 19 },
      ],
    };
    const manifest = {
      id: 'story_ep01_dry',
      kind: 'story',
      intervalCount: 3,
      beats: [],
    };
    selectBeatSession('story_ep01_dry', planSignatureOf(base), manifest);

    const { rerender, getByTestId } = render(
      <Harness
        metrics={{ elapsedTime: 10, distance: 30, watts: 126, rowingState: 1 }}
        tracker={{
          phase: 'work',
          source: 'phone',
          intervalNo: 1,
          base: { t: 0, d: 0 },
          splits: [],
        }}
        workout={base}
        status="rowing"
      />
    );
    await act(async () => {});
    expect(getByTestId('coached-active').textContent).toBe('true');

    // Add warm-up, add cool-down, AND slide mid-session watts from 126 W -> 150 W
    const adjusted = {
      type: 'int',
      ints: [
        {
          role: 'warmup',
          work: 300,
          unit: 's',
          rest: 60,
          watts: 120,
          rate: 18,
        },
        { work: 720, unit: 's', rest: 60, watts: 150, rate: 19 },
        { work: 720, unit: 's', rest: 60, watts: 150, rate: 19 },
        { work: 720, unit: 's', rest: 0, watts: 150, rate: 19 },
        {
          role: 'cooldown',
          work: 300,
          unit: 's',
          rest: 0,
          watts: 100,
          rate: 18,
        },
      ],
    };
    rerender(
      <Harness
        metrics={{ elapsedTime: 20, distance: 60, watts: 150, rowingState: 1 }}
        tracker={{
          phase: 'work',
          source: 'phone',
          intervalNo: 2,
          base: { t: 0, d: 0 },
          splits: [],
        }}
        workout={adjusted}
        status="rowing"
      />
    );
    await act(async () => {});
    expect(getByTestId('coached-active').textContent).toBe('true');
    expect(getBeatSession().sessionId).toBe('story_ep01_dry');
  });
});

describe('useScriptedSession — Story warm-up briefing timing (#1000 AC 5, AC 7)', () => {
  it('does not cancel the intro when the athlete starts rowing the warm-up, and arms the briefing wall-clock tick in warm-up rest (B6, B7)', async () => {
    const { EP01_ID, EP01_MANIFEST, buildEp01Workout } =
      await import('../../stories/ep01Dry.js');
    const { markPlannerStarted } =
      await import('../../services/beatSessionState.js');
    const { setWarmup } = await import('../../live-erg/intervalModel.js');
    const workout = setWarmup(buildEp01Workout(200), 300);
    expect(workout.ints[0].role).toBe('warmup');
    expect(workout.ints[0].rest).toBeGreaterThan(0);
    // Story plan signature is saved from the core work intervals.
    selectBeatSession(
      EP01_ID,
      planSignatureOf(buildEp01Workout(200)),
      EP01_MANIFEST
    );

    function Harness({ tracker, metrics, status = 'connected' }) {
      useScriptedSession({
        metrics,
        tracker,
        workout,
        status,
        storage: window.localStorage,
      });
      return null;
    }
    const idle = {
      elapsedTime: 0,
      distance: 0,
      workoutState: 0,
      rowingState: 0,
      strokeRate: 0,
      strokeRateElapsedTime: 0,
    };
    const ready = { phase: 'ready', intervalNo: 0, base: null, source: 'pm5' };

    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const { rerender } = render(<Harness tracker={ready} metrics={idle} />);
      await act(async () => {});
      act(() => {
        markPlannerStarted();
      });

      // Briefing lines already played and the intro is still sounding.
      const s = getBeatSession();
      s.engineState = {
        ...(s.engineState ?? {}),
        played: ['ep01_b1_summons'],
      };
      runtimeMock.hasScriptActivity.mockReturnValue(true);
      runtimeMock.cancelScript.mockClear();

      // Athlete starts rowing the warm-up: ready -> work on the warm-up
      // segment must NOT count as the Story's first stroke (B7).
      vi.setSystemTime(2000);
      rerender(
        <Harness
          tracker={{
            phase: 'work',
            intervalNo: 1,
            base: { t: 0, d: 0 },
            source: 'pm5',
          }}
          metrics={{
            elapsedTime: 2,
            distance: 6,
            rowingState: 1,
            strokeRate: 18,
            strokeRateElapsedTime: 2,
          }}
          status="rowing"
        />
      );
      await act(async () => {});
      expect(runtimeMock.cancelScript).not.toHaveBeenCalled();

      // Warm-up rest (tracker interval 2): the athlete sits idle, so only the
      // 500 ms wall-clock tick can advance the briefing (B6).
      runtimeMock.playScriptIntent.mockClear();
      const restStart = Date.now();
      rerender(
        <Harness
          tracker={{
            phase: 'rest',
            intervalNo: 2,
            base: { t: 0, d: 0 },
            source: 'phone',
            restS: 60,
            restStart,
          }}
          metrics={{
            elapsedTime: 300,
            distance: 900,
            rowingState: 0,
            strokeRate: 0,
            strokeRateElapsedTime: 300,
          }}
        />
      );
      await act(async () => {});
      // Advance in 500 ms steps so each wall-clock tick renders, as it
      // would while the athlete sits idle in warm-up rest.
      for (let t = 0; t < 42000; t += 500) {
        await act(async () => {
          vi.advanceTimersByTime(500);
        });
      }
      const ids = runtimeMock.playScriptIntent.mock.calls.map(([i]) => i.id);
      // ep01_b1_summons was already played before the warm-up.
      expect(ids).toEqual([
        'ep01_b2_witness',
        'ep01_b3_plan',
        'ep01_b4_marks',
        'ep01_b5_ready',
        'ep01_open_tone',
      ]);
      expect(getBeatSession().engineState.readyAt).toBe(restStart);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('offers the opening summons on a fresh direct first pull', async () => {
  const { EP01_ID, EP01_MANIFEST, buildEp01Workout } =
    await import('../../stories/ep01Dry.js');
  const { markPlannerStarted } =
    await import('../../services/beatSessionState.js');
  const workout = buildEp01Workout(200);
  selectBeatSession(EP01_ID, planSignatureOf(workout), EP01_MANIFEST);
  const ready = { phase: 'ready', intervalNo: 1, source: 'phone', splits: [] };
  const { rerender } = render(
    <Harness tracker={ready} workout={workout} status="idle" metrics={null} />
  );
  act(() => markPlannerStarted());
  rerender(
    <Harness
      tracker={{ ...ready, phase: 'work', base: { t: 0, d: 0 } }}
      workout={workout}
      status="rowing"
      metrics={{ elapsedTime: 1, distance: 4, rowingState: 1, strokeRate: 19 }}
    />
  );
  await act(async () => {});
  expect(
    runtimeMock.playScriptIntent.mock.calls.some(
      ([intent]) => intent.id === 'ep01_b1_summons'
    )
  ).toBe(true);
});
