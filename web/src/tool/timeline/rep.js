import {
  directionAt,
  frameAt,
  repInfo,
  timeAt,
} from '../../anatomy/utils/rep.js';

// The rep timeline (#758 D8): today's reducer rules, moved unchanged. Tick
// stops on the last frame, play restarts from 0 there, step clamps at both
// ends. The squat wrapper passes it; the shell never branches on the kind.
const clampFrame = (n, last) => Math.max(0, Math.min(last, Math.round(n)));

export const REP_TIMELINE = Object.freeze({
  info: (rep, phases) => repInfo(rep, phases.length),
  frameAt,
  timeAt,
  tick: (frame, delta, last) =>
    frame + delta >= last
      ? { frame: last, playing: false }
      : { frame: frame + delta },
  play: (frame, last) => (frame >= last ? 0 : frame),
  step: (frame, delta, last) => clampFrame(frame + delta, last),
  clamp: clampFrame,
  position: (info, frame) => info.s[frame],
  series: directionAt,
});
