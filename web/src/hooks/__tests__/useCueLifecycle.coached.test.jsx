import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
} from '../../live-erg/liveErgFlag.js';
import { CUES_ENABLED_KEY } from '../../utils/cueSettings.js';
import {
  clearBeatSession,
  getBeatSession,
  markBeatDisconnected,
  markFinishAnnounced,
  recordEndReason,
  selectBeatSession,
  setBeatEngineState,
} from '../../services/beatSessionState.js';

const runtimeMock = vi.hoisted(() => ({
  playLifecycle: vi.fn().mockResolvedValue('started'),
  cancelScript: vi.fn(),
  cancelAll: vi.fn(),
  clearPending: vi.fn(),
  setMuted: vi.fn(),
}));

vi.mock('../../services/cueRuntime.js', () => ({
  playLifecycle: (...args) => runtimeMock.playLifecycle(...args),
  getCueRuntime: () => ({
    player: {
      cancelScript: runtimeMock.cancelScript,
      cancelAll: runtimeMock.cancelAll,
      clearPending: runtimeMock.clearPending,
      setMuted: runtimeMock.setMuted,
    },
  }),
}));

import { useCueLifecycle } from '../useCueLifecycle.js';

function Harness({ status, saveState = 'idle' }) {
  useCueLifecycle(status, saveState);
  return null;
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

describe('useCueLifecycle — coached session reconnect, natural finish, and single finish', () => {
  it('preserves selected coached session through initial connect and marks unverified on genuine disconnect', async () => {
    selectBeatSession('steady', 'sig-1');
    setBeatEngineState({
      played: ['steady_intro'],
      missed: [],
      memory: {},
      unverified: false,
    });

    const { rerender } = render(<Harness status="idle" />);
    // Initial PM5 connect -> session preserved!
    rerender(<Harness status="connected" />);
    await act(async () => {});
    expect(getBeatSession().sessionId).toBe('steady');
    expect(getBeatSession().hasConnected).toBe(true);
    expect(Boolean(getBeatSession().engineState?.unverified)).toBe(false);

    // Genuine disconnect (connected -> idle) -> marks unverified & preserves played beats
    rerender(<Harness status="idle" />);
    await act(async () => {});
    expect(getBeatSession().engineState.unverified).toBe(true);
    expect(getBeatSession().engineState.played).toEqual(['steady_intro']);
    expect(runtimeMock.cancelAll).toHaveBeenCalled();
  });

  it('uses waitForScript on natural finish and cuts script on manual END', async () => {
    selectBeatSession('steady', 'sig-1');
    const { rerender } = render(<Harness status="rowing" />);
    rerender(<Harness status="finished" />);
    await act(async () => {});
    expect(runtimeMock.playLifecycle).toHaveBeenCalledWith(
      'finish',
      expect.any(String),
      { waitForScript: true }
    );
    expect(runtimeMock.cancelScript).not.toHaveBeenCalled();

    // Reset and test manual END
    vi.clearAllMocks();
    selectBeatSession('steady', 'sig-1');
    recordEndReason('manual');
    const { rerender: rerender2 } = render(<Harness status="rowing" />);
    rerender2(<Harness status="finished" />);
    await act(async () => {});
    expect(runtimeMock.cancelScript).toHaveBeenCalledTimes(1);
    expect(runtimeMock.playLifecycle).toHaveBeenCalledWith(
      'finish',
      expect.any(String),
      { waitForScript: false }
    );
  });

  it('never announces finish twice when Just Row plannedComplete is followed by manual END', async () => {
    selectBeatSession('steady', 'sig-1');
    recordEndReason('plannedComplete');
    markFinishAnnounced();

    const { rerender } = render(<Harness status="rowing" />);
    recordEndReason('manual');
    rerender(<Harness status="finished" />);
    await act(async () => {});
    expect(runtimeMock.playLifecycle).not.toHaveBeenCalledWith(
      'finish',
      expect.anything(),
      expect.anything()
    );
  });
  it('ignores a disconnect recorded before the first connect (hasConnected guard)', () => {
    selectBeatSession('steady', 'sig-1');
    setBeatEngineState({
      played: [],
      missed: [],
      memory: {},
      unverified: false,
    });
    expect(getBeatSession().hasConnected).toBe(false);
    markBeatDisconnected();
    expect(getBeatSession().engineState.unverified).toBe(false);
    expect(getBeatSession().sessionId).toBe('steady');
  });
});
