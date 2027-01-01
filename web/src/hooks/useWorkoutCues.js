import { useEffect, useRef, useState } from 'react';
import { readLiveErgFlag } from '../live-erg/liveErgFlag.js';
import { bandForInterval } from '../live-erg/intervalModel.js';
import {
  getCueRuntime,
  playIntent,
  warmVoice,
} from '../services/cueRuntime.js';
import {
  getBeatSession,
  isBeatReserved,
  isScriptBusy,
  isStorySession,
} from '../services/beatSessionState.js';
import {
  readCueChatter,
  readCueVoice,
  readCuesEnabled,
} from '../utils/cueSettings.js';
import { createCueState, detectCues } from '../utils/cueTriggers.js';

// Cues that keep playing in coached sessions even when a script beat is active.
// Telemetry cues (zone, rate, hit/miss, split, target announce) give way (#983).
const KEEP_DURING_SCRIPT = new Set([
  'go',
  'rest',
  'half',
  'lastmin',
  'last500',
  'finish',
]);

// Reactive cues suppressed during a Story Session (#987 AC 11):
// halfway (collides with 6:00 check bell), lastmin (story plays dry/lastmin-1),
// rate (story runs its own 20 s checks), and transition/finish lines replaced
// by the story's own beats.
const STORY_SUPPRESSED = new Set([
  'half',
  'lastmin',
  'rate',
  'go',
  'rest',
  'finish',
]);

// Runs the cue triggers on each new PM5 sample (#785). Off unless the athlete
// turned on both the new live screen and Voice cues (beta); then it does
// nothing at all. The settings are read once, when the piece starts.
export function useWorkoutCues({ metrics, tracker, workout, storage }) {
  const [settings] = useState(() => ({
    on: readLiveErgFlag(storage) && readCuesEnabled(storage),
    voice: readCueVoice(storage),
    chatter: readCueChatter(storage),
  }));
  const stateRef = useRef(null);
  const seenRef = useRef(null);

  useEffect(() => {
    if (!settings.on) return;
    warmVoice(settings.voice, bandForInterval(workout, 1)?.target);
    // Once per piece: the clips decoded now are the ones the first cues need.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  useEffect(() => {
    if (!settings.on || !metrics || seenRef.current === metrics) return;
    seenRef.current = metrics;
    // Defense-in-depth (#1000 AC 6): zero generic reactive coaching cues
    // (zone, target, hit/miss, split, rate, or transition) may fire during a
    // Story Session.
    if (isStorySession()) return;
    const { state, intents } = detectCues(
      stateRef.current ?? createCueState(),
      {
        sample: metrics,
        tracker,
        workout,
        nowMs: globalThis.performance.now(),
        chatter: settings.chatter,
      }
    );
    stateRef.current = state;
    const isScripted = Boolean(getBeatSession().sessionId);
    const isStory = isStorySession();
    const scriptActive =
      isScripted &&
      (isScriptBusy() || getCueRuntime().player.hasScriptActivity());
    const reserved = isStory && isBeatReserved();
    for (const intent of intents) {
      if (isStory && (reserved || STORY_SUPPRESSED.has(intent.event))) {
        continue;
      }
      if (isScripted && scriptActive && !KEEP_DURING_SCRIPT.has(intent.event)) {
        continue;
      }
      const nextIntent = isScripted
        ? {
            ...intent,
            protect: intent.event === 'go' || intent.event === 'rest',
            coachedGoLead: !isStory && intent.event === 'go',
          }
        : intent;
      playIntent(nextIntent, settings.voice);
    }
  }, [settings, metrics, tracker, workout]);
}
