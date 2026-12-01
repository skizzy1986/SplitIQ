import { useEffect, useRef, useState } from 'react';
import { readLiveErgFlag } from '../live-erg/liveErgFlag.js';
import { unlockCueAudio } from '../services/cueAudio.js';
import {
  markCuesOnboarded,
  readCueVoice,
  readCuesEnabled,
  readCuesOnboarded,
} from '../utils/cueSettings.js';

// The cues that come from the PM5 connection and the save, not from a sample
// (#785). They read `status` here in ErgLiveView on purpose: usePM5 sets the
// last sample and the finished status in one callback, so the live screen
// unmounts before it ever renders the end sample, and its tracker never sees
// the piece finish. The player is loaded only when the cues are on.
const loadRuntime = () => import('../services/cueRuntime.js');

// usePM5 also sets `connected` whenever rowingState is not 1, so every
// interval rest and Just Row pause goes rowing -> connected. The start line
// is for a new connection only.
const BEFORE_CONNECT = new Set(['connecting', 'choosing', 'idle']);

export function useCueLifecycle(status, saveState, storage) {
  const [on] = useState(
    () => readLiveErgFlag(storage) && readCuesEnabled(storage)
  );
  const prevStatus = useRef(status);
  const prevSave = useRef(saveState);

  useEffect(() => {
    const before = prevStatus.current;
    prevStatus.current = status;
    if (!on || status === before) return;
    const voice = readCueVoice(storage);
    if (status === 'connected' && BEFORE_CONNECT.has(before)) {
      const first = !readCuesOnboarded(storage);
      loadRuntime()
        .then((rt) =>
          rt.playLifecycle(first ? 'onboard' : 'session_start', voice)
        )
        .then((result) => {
          // Heard only once it actually plays (no audio, muted or a failed
          // load leaves it for next time).
          if (first && result === 'started') markCuesOnboarded(storage);
        });
    } else if (status === 'finished' && before !== 'idle') {
      loadRuntime().then((rt) => rt.playLifecycle('finish', voice));
    } else if (status === 'idle') {
      // DONE: the session-end line may be speaking; let it finish.
      loadRuntime().then((rt) => {
        rt.getCueRuntime().player.clearPending();
        rt.getCueRuntime().player.setMuted(false);
      });
    } else if (status === 'error') {
      loadRuntime().then((rt) => {
        rt.getCueRuntime().player.cancelAll();
        rt.getCueRuntime().player.setMuted(false);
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
      // Leaving the screen lets a speaking line (session end) finish.
      loadRuntime().then((rt) => {
        const { player } = rt.getCueRuntime();
        player.clearPending();
        player.setMuted(false);
      });
    },
    [on]
  );

  return {
    // Call inside the tap that connects: the audio context only starts there.
    unlock() {
      if (on) unlockCueAudio();
    },
  };
}
