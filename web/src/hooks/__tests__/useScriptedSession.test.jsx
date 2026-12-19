import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, act } from '@testing-library/react';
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
  warmScriptClips: vi.fn(),
  playLifecycle: vi.fn().mockResolvedValue('started'),
  cancelScript: vi.fn(),
  hasScriptActivity: vi.fn(() => false),
  isMuted: vi.fn(() => false),
}));

vi.mock('../../services/cueRuntime.js', () => ({
  playScriptIntent: (...args) => runtimeMock.playScriptIntent(...args),
  warmScriptClips: (...args) => runtimeMock.warmScriptClips(...args),
  playLifecycle: (...args) => runtimeMock.playLifecycle(...args),
  getCueRuntime: () => ({
    player: {
      cancelScript: runtimeMock.cancelScript,
      hasScriptActivity: runtimeMock.hasScriptActivity,
      isMuted: runtimeMock.isMuted,
    },
  }),
}));

import { useScriptedSession } from '../useScriptedSession.js';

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
