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
