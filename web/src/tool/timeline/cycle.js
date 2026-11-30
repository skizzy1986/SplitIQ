import {
  cycleInfo,
  frameAt,
  frameNear,
  timeAt,
  wrapFrame,
} from '../../anatomy/utils/cycle.js';

// The cycle timeline (#758 D8), for the row from #760: the #758 table on
// anatomy/utils/cycle.js. Tick and step wrap, play continues from where it is,
// a rate change keeps the cycle position, the pose reads `u` and there is one
// series. No shipped root imports it until #760, so the squat carries none of
// its bytes.
const wrap = (n, last) => wrapFrame({ frames: last + 1 }, n);

export const CYCLE_TIMELINE = Object.freeze({
  info: (stroke, phases, { spm }) => cycleInfo(stroke, phases, spm),
  frameAt,
  timeAt,
  tick: (frame, delta, last) => ({ frame: wrap(frame + delta, last) }),
  play: (frame) => frame,
  step: (frame, delta, last) => wrap(frame + delta, last),
  clamp: wrap,
  // A rate outside the config's rates keeps the current one.
  rateChange: (info, frame, spm, { stroke, phases, rates }) => {
    const next =
      spm >= rates.min && spm <= rates.max
        ? cycleInfo(stroke, phases, spm)
        : null;
    return next
      ? { info: next, frame: frameNear(next, info.u[frame]) }
      : { info, frame };
  },
  position: (info, frame) => info.u[frame],
  series: () => 0,
});
