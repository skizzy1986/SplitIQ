import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

// What the 3D view is showing: a frame of the reference rep, whether it is
// playing, which layers are on, and whether the activation heatmap is
// colouring them. Of these, only the time is written to the URL hash, by
// SquatApp once a move settles; `moved` is what keeps the first load, and a
// link applied on arrival, from writing it back.
//
// `heatmap` is a sibling of `layers`, not a member: layers are meshes and
// setLayers' contract is {muscles, skeleton, skin, clothes, body}, while the
// heatmap is a colouring mode over whichever meshes are showing. Which layers
// a movement has, and what each starts as, come from its config (`layers`).
const INITIAL = {
  frame: 0,
  playing: false,
  moved: false,
  heatmap: false,
};

// `timeline` is the adapter (tool/timeline/): how a tick, a play and a step
// move the frame for this kind of movement.
export function viewReducer(state, action, timeline) {
  const clampFrame = timeline.clamp;
  switch (action.type) {
    // A link arriving: the whole view becomes the link. Never playing, and
    // not a user move, so nothing is written back over the link just opened.
    case 'link':
      return {
        ...state,
        frame:
          action.frame === undefined
            ? state.frame
            : clampFrame(action.frame, action.last),
        layers: action.layers ?? state.layers,
        heatmap: action.heatmap ?? state.heatmap,
        playing: false,
        moved: false,
      };
    case 'frame':
      return {
        ...state,
        frame: clampFrame(action.frame, action.last),
        playing: false,
        moved: true,
      };
    case 'step':
      return {
        ...state,
        frame: timeline.step(state.frame, action.delta, action.last),
        playing: false,
        moved: true,
      };
    case 'phase': {
      const to = action.starts?.[action.code];
      if (to === undefined) return state;
      return { ...state, frame: to, playing: false, moved: true };
    }
    case 'play':
      return {
        ...state,
        frame: timeline.play(state.frame, action.last),
        playing: true,
        moved: true,
      };
    case 'pause':
      return state.playing ? { ...state, playing: false, moved: true } : state;
    case 'tick': {
      if (!state.playing) return state;
      return {
        ...state,
        ...timeline.tick(state.frame, action.delta ?? 1, action.last),
      };
    }
    case 'layer':
      return state.layers[action.name] === undefined
        ? state
        : { ...state, layers: { ...state.layers, [action.name]: !!action.on } };
    case 'heatmap':
      return { ...state, heatmap: !!action.on };
    default:
      return state;
  }
}

// The config's layers at their defaults, less any the link hides.
const layersOf = ({ available, defaults }, hide) =>
  Object.fromEntries(
    available.map((id) => [id, defaults[id] && !hide?.includes(id)])
  );

const NO_LINK = { arrival: 0, t: null, hide: null, heat: false };

/**
 * `rep` is the manifest's meta.rep (null until it loads). `link` is the hash's
 * view keys plus its `arrival` count (useSquatHashState): the view starts as
 * the link, and becomes the link again each time a new one arrives. Its own
 * hash writes are not arrivals, so they are never fed back.
 *
 * `movement` is the config whose phases and halves name what the rep's codes
 * mean. `series` is the half the frame is in (0 before the turn, 1 from it)
 * and `direction` is that half's name.
 */
export function useAnatomyViewState(rep, link = NO_LINK, movement, timeline) {
  const reducer = useCallback(
    (s, a) => viewReducer(s, a, timeline),
    [timeline]
  );
  const [state, dispatch] = useReducer(reducer, link, (l) => ({
    ...INITIAL,
    layers: layersOf(movement.layers, l.hide),
    heatmap: !!l.heat,
  }));
  const { phases, layers } = movement;
  const { directions } = movement.timeline;
  const { frameAt, timeAt } = timeline;
  const info = useMemo(
    () => timeline.info(rep, phases),
    [timeline, rep, phases]
  );

  // Read in the effect below, which keys on the arrival alone.
  const latest = useRef(link);
  useEffect(() => {
    latest.current = link;
  });
  // Which arrival the layers, and the time, were last applied for. Layers
  // apply at once; the time waits for the rep, which it needs to snap to a
  // frame. The initial state already holds arrival 0's layers.
  const applied = useRef({ layers: link.arrival, seek: null });
  useEffect(() => {
    const l = latest.current;
    const a = applied.current;
    const layersDue = a.layers !== l.arrival;
    const seekDue = !!info && a.seek !== l.arrival;
    if (!layersDue && !seekDue) return;
    a.layers = l.arrival;
    if (seekDue) a.seek = l.arrival;
    dispatch({
      type: 'link',
      ...(layersDue && {
        layers: layersOf(layers, l.hide),
        heatmap: !!l.heat,
      }),
      ...(seekDue && { frame: frameAt(info, l.t ?? 0), last: info.last }),
    });
  }, [info, layers, frameAt, link.arrival]);

  // setInterval, not rAF, and nothing runs while paused. Each tick advances by
  // the frames of elapsed time, not by one: a device that cannot render at
  // 50 Hz skips frames rather than playing the rep in slow motion. The clock is
  // window.performance.now(), which is monotonic, so a wall-clock step backwards
  // cannot stall playback. The tick reads the current frame inside the reducer.
  useEffect(() => {
    if (!state.playing || !info) return;
    const ms = info.dt * 1000;
    let due = window.performance.now();
    const id = setInterval(() => {
      const delta = Math.floor((window.performance.now() - due) / ms);
      if (delta < 1) return;
      due += delta * ms;
      dispatch({ type: 'tick', delta, last: info.last });
    }, ms);
    return () => clearInterval(id);
  }, [state.playing, info]);

  const setFrame = useCallback(
    (frame) => info && dispatch({ type: 'frame', frame, last: info.last }),
    [info]
  );
  const setTime = useCallback(
    (sec) =>
      info &&
      dispatch({ type: 'frame', frame: frameAt(info, sec), last: info.last }),
    [info, frameAt]
  );
  const step = useCallback(
    (delta) => info && dispatch({ type: 'step', delta, last: info.last }),
    [info]
  );
  const jumpToPhase = useCallback(
    (code) => info && dispatch({ type: 'phase', code, starts: info.starts }),
    [info]
  );
  const play = useCallback(
    () => info && dispatch({ type: 'play', last: info.last }),
    [info]
  );
  const pause = useCallback(() => info && dispatch({ type: 'pause' }), [info]);
  const setLayer = useCallback(
    (name, on) => dispatch({ type: 'layer', name, on }),
    []
  );
  const setHeatmap = useCallback((on) => dispatch({ type: 'heatmap', on }), []);

  return useMemo(() => {
    const actions = {
      playing: state.playing,
      moved: state.moved,
      layers: state.layers,
      heatmap: state.heatmap,
      setFrame,
      setTime,
      step,
      jumpToPhase,
      play,
      pause,
      setLayer,
      setHeatmap,
    };
    if (!info) {
      return {
        ...actions,
        ready: false,
        dt: null,
        frames: 0,
        frame: 0,
        t: 0,
        s: 0,
        pct: 0,
        phaseCode: null,
        phase: null,
        series: 0,
        direction: directions[0],
      };
    }
    const frame = Math.min(state.frame, info.last);
    const s = timeline.position(info, frame);
    const phaseCode = info.ph[frame];
    const series = timeline.series(info, frame);
    return {
      ...actions,
      ready: true,
      dt: info.dt,
      frames: info.frames,
      frame,
      t: timeAt(info, frame),
      s,
      pct: Math.round(s * 100),
      phaseCode,
      phase: phases[phaseCode].name,
      series,
      direction: directions[series],
    };
  }, [
    info,
    timeline,
    timeAt,
    phases,
    directions,
    state,
    setFrame,
    setTime,
    step,
    jumpToPhase,
    play,
    pause,
    setLayer,
    setHeatmap,
  ]);
}
