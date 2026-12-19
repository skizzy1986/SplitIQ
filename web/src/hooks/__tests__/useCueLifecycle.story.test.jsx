import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import {
  LIVE_ERG_FLAG_KEY,
  LIVE_ERG_FLAG_ON,
} from '../../live-erg/liveErgFlag.js';
import {
  CUES_ENABLED_KEY,
  CUES_VOICE_KEY,
  readCueVoice,
} from '../../utils/cueSettings.js';
import {
  clearBeatSession,
  getBeatSession,
  getVoiceOverride,
  markBeatConnected,
  markBeatDisconnected,
  recordEndReason,
  selectBeatSession,
} from '../../services/beatSessionState.js';
import { EP01_ID, EP01_MANIFEST } from '../../stories/ep01Dry.js';

const rtMock = vi.hoisted(() => ({
  playLifecycle: vi.fn().mockResolvedValue('started'),
  playStoryTail: vi.fn().mockResolvedValue('started'),
  cancelAll: vi.fn(),
  cancelScript: vi.fn(),
  clearPending: vi.fn(),
  setMuted: vi.fn(),
}));

vi.mock('../../services/cueRuntime.js', () => ({
  playLifecycle: (...a) => rtMock.playLifecycle(...a),
  playStoryTail: (...a) => rtMock.playStoryTail(...a),
  getCueRuntime: () => ({
    player: {
      cancelAll: rtMock.cancelAll,
      cancelScript: rtMock.cancelScript,
      clearPending: rtMock.clearPending,
      setMuted: rtMock.setMuted,
    },
  }),
}));

import { useCueLifecycle } from '../useCueLifecycle.js';

function Harness({ status, storage }) {
  useCueLifecycle(status, 'idle', storage);
  return null;
}

function makeStorage(voice = 'encouraging') {
  const m = new Map([
    [LIVE_ERG_FLAG_KEY, LIVE_ERG_FLAG_ON],
    [CUES_ENABLED_KEY, '1'],
    [CUES_VOICE_KEY, voice],
  ]);
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

describe('useCueLifecycle — Story Sessions (#987)', () => {
  beforeEach(() => {
    clearBeatSession();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    clearBeatSession();
  });

  it('plays story closing tail on natural finish without reactive finish, and preserves stored voice preference', async () => {
    for (const storedVoice of ['encouraging', 'technical']) {
      clearBeatSession();
      vi.clearAllMocks();
      const storage = makeStorage(storedVoice);
      selectBeatSession(EP01_ID, 'sig', EP01_MANIFEST);
      expect(getVoiceOverride()).toBe('dry');

      const { rerender, unmount } = render(
        <Harness status="rowing" storage={storage} />
      );
      rerender(<Harness status="finished" storage={storage} />);
      await act(async () => {});

      expect(rtMock.playStoryTail).toHaveBeenCalledTimes(1);
      expect(rtMock.playLifecycle).not.toHaveBeenCalledWith(
        'finish',
        expect.anything(),
        expect.anything()
      );
      // Stored voice preference was never overwritten
      expect(readCueVoice(storage)).toBe(storedVoice);
      unmount();
      expect(getVoiceOverride()).toBeNull();
      expect(readCueVoice(storage)).toBe(storedVoice);
    }
  });

  it('stops everything immediately and skips closing tail on manual END', async () => {
    const storage = makeStorage('encouraging');
    selectBeatSession(EP01_ID, 'sig', EP01_MANIFEST);

    const { rerender } = render(<Harness status="rowing" storage={storage} />);
    recordEndReason('manual');
    rerender(<Harness status="finished" storage={storage} />);
    await act(async () => {});

    expect(rtMock.cancelAll).toHaveBeenCalled();
    expect(rtMock.playStoryTail).not.toHaveBeenCalled();
    expect(getBeatSession().sessionId).toBeNull();
    expect(getVoiceOverride()).toBeNull();
  });

  it('does not play closing tail on unverified finish after disconnect', async () => {
    const storage = makeStorage('dry');
    selectBeatSession(EP01_ID, 'sig', EP01_MANIFEST);
    markBeatConnected();
    markBeatDisconnected();

    const { rerender } = render(<Harness status="rowing" storage={storage} />);
    rerender(<Harness status="finished" storage={storage} />);
    await act(async () => {});

    expect(rtMock.playStoryTail).not.toHaveBeenCalled();
  });
});
