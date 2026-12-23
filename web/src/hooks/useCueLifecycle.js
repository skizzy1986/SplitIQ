import { useEffect, useRef } from 'react';
import { readLiveErgFlag } from '../live-erg/liveErgFlag.js';
import { unlockCueAudio } from '../services/cueAudio.js';
import {
  clearBeatSession,
  getBeatSession,
  getEndReason,
  hasFinishAnnounced,
  isStorySession,
  markBeatConnected,
  markBeatDisconnected,
  markFinishAnnounced,
  setBeatCaption,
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
      // Story Sessions own the opening 0:40 briefing; never play generic
      // onboard or session_start lifecycle audio over them (#1000 AC 6).
      if (isStorySession()) return;
      const first = !readCuesOnboarded(storage);
      loadRuntime()
        .then((rt) =>
          rt.playLifecycle(first ? 'onboard' : 'session_start', voice)
        )
        .then((r) => {
          if (first && r === 'started') markCuesOnboarded(storage);
        });
    } else if (status === 'finished' && before !== 'idle') {
      if (
        isStorySession() &&
        getEndReason() === 'manual' &&
        hasFinishAnnounced()
      ) {
        loadRuntime().then((rt) => rt.getCueRuntime().player.cancelAll?.());
        setBeatCaption(null);
        clearBeatSession();
      } else if (!hasFinishAnnounced()) {
        markFinishAnnounced();
        const manual = getEndReason() === 'manual';
        const session = getBeatSession();
        const hasScript = Boolean(session.sessionId);
        const story = isStorySession();
        loadRuntime().then((rt) => {
          if (story) {
            if (manual) {
              rt.getCueRuntime().player.cancelAll?.();
              setBeatCaption(null);
              clearBeatSession();
              return;
            }
            if (!session.engineState?.unverified && session.manifest?.tail) {
              return rt.playStoryTail(session.manifest, {
                onCaption: setBeatCaption,
              });
            }
            return;
          }
          if (manual) rt.getCueRuntime().player.cancelScript?.();
          return hasScript
            ? rt.playLifecycle('finish', voice, { waitForScript: !manual })
            : rt.playLifecycle('finish', voice);
        });
      }
    } else if (status === 'idle' || status === 'error') {
      const dropped = ACTIVE_LINK.has(before);
      if (dropped) markBeatDisconnected();
      // Cancelling or retrying a PM5 scan before connecting must never wipe an
      // armed Story Session (#1000 AC 4).
      else if (status === 'idle' && !isStorySession()) clearBeatSession();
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
