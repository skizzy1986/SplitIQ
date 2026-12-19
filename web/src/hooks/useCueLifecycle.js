import { useEffect, useRef } from 'react';
import { readLiveErgFlag } from '../live-erg/liveErgFlag.js';
import { unlockCueAudio } from '../services/cueAudio.js';
import {
  clearBeatSession,
  getBeatSession,
  getEndReason,
  hasFinishAnnounced,
  markBeatConnected,
  markBeatDisconnected,
  markFinishAnnounced,
} from '../services/beatSessionState.js';
import {
  markCuesOnboarded,
  readCueVoice,
  readCuesEnabled,
  readCuesOnboarded,
} from '../utils/cueSettings.js';

const BEFORE_CONNECT = new Set([
  'idle',
  'scanning',
  'choosing',
  'connecting',
  'error',
]);
const ACTIVE_LINK = new Set(['connected', 'rowing']);
const loadRuntime = () => import('../services/cueRuntime.js');

export function useCueLifecycle(status, saveState, storage) {
  const on = readLiveErgFlag(storage) && readCuesEnabled(storage);
  const prevStatus = useRef(status);
  const prevSave = useRef(saveState);

  useEffect(() => {
    const before = prevStatus.current;
    prevStatus.current = status;
    if (!on || status === before) return;
    const voice = readCueVoice(storage);
    if (status === 'connected' && BEFORE_CONNECT.has(before)) {
      markBeatConnected();
      const first = !readCuesOnboarded(storage);
      loadRuntime()
        .then((rt) =>
          rt.playLifecycle(first ? 'onboard' : 'session_start', voice)
        )
        .then((r) => {
          if (first && r === 'started') markCuesOnboarded(storage);
        });
    } else if (status === 'finished' && before !== 'idle') {
      if (!hasFinishAnnounced()) {
        markFinishAnnounced();
        const manual = getEndReason() === 'manual';
        const hasScript = Boolean(getBeatSession().sessionId);
        loadRuntime().then((rt) => {
          if (manual) rt.getCueRuntime().player.cancelScript?.();
          return hasScript
            ? rt.playLifecycle('finish', voice, { waitForScript: !manual })
            : rt.playLifecycle('finish', voice);
        });
      }
    } else if (status === 'idle' || status === 'error') {
      const dropped = ACTIVE_LINK.has(before);
      if (dropped) markBeatDisconnected();
      else if (status === 'idle') clearBeatSession();
      loadRuntime().then((rt) => {
        const { player } = rt.getCueRuntime();
        if (dropped || status === 'error') player.cancelAll();
        else player.clearPending();
        player.setMuted(false);
      });
    }
  }, [on, status, storage]);

  useEffect(() => {
    const before = prevSave.current;
    prevSave.current = saveState;
    if (!on || saveState === before) return;
    if (saveState === 'saved' || saveState === 'queued') {
      loadRuntime().then((rt) =>
        rt.playLifecycle('session_end', readCueVoice(storage))
      );
    }
  }, [on, saveState, storage]);

  useEffect(
    () => () => {
      if (!on) return;
      clearBeatSession();
      loadRuntime().then((rt) => {
        const { player } = rt.getCueRuntime();
        player.cancelScript?.();
        player.clearPending();
        player.setMuted(false);
      });
    },
    [on]
  );

  return {
    unlock() {
      if (on) unlockCueAudio();
    },
  };
}
