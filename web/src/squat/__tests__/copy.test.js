import { SQUAT_COPY } from '../constants/copy.js';

// #758 spec §2.4 and D10: every string the shell shows for the squat, each
// pinned to the words the page used before 5d moved them into copy.js. The
// expected values are literals written here, never the constants copy.js is
// built from, so a change to any of them, in copy.js or in the constant it
// reads, fails here. New in 5d, so not a pin edit. Nested keys (the
// capability and scene-error messages, the theme options, the layer names)
// are pinned whole.
const LITERALS = {
  staleLink: 'That link points to a muscle this version does not have.',
  referenceRep:
    'Reference rep: 85 kg lifter, 100 kg bar (about 80–85% 1RM), touch-and-go.',
  musclesTitle: 'Every muscle in the lift',
  musclesLoading: 'Loading the muscle list…',
  musclesFailed:
    'The muscle list needs the model data, which could not be loaded. Retry above, or reload the page.',
  phasesTitle: 'The rep in five phases',
  phasesOpen: 'Cues and faults',
  modelledNote:
    'Every value on this page comes from a modelled reference rep, not a recording. Muscle activation is estimated from joint moments, not measured.',
  methodOpen: 'Method and limits',
  strainTitle: 'Working hardest now',
  heatTendons: 'Tendons are not coloured.',
  heatOthers: 'Others greyed.',
  cameraWaiting: 'Camera controls work once the 3D model is drawn.',
  viewFront: 'Front',
  viewFrontLabel: 'Front (anterior) view',
  viewBack: 'Back',
  viewBackLabel: 'Back (posterior) view',
  viewLeft: 'Left',
  viewLeftLabel: 'Left side (lateral) view',
  viewRight: 'Right',
  viewRightLabel: 'Right side (lateral) view',
  cameraTitle: 'Camera controls',
  cameraHint: 'Arrows rotate · + / − zoom',
  cameraReset: 'Reset',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  capability: {
    webgl: 'The 3D view needs WebGL, which this browser did not provide.',
    decompression:
      'This browser cannot unpack the anatomy data. Update the browser and reload.',
    worker:
      'This browser cannot run background tasks, which the 3D view needs to unpack its data.',
  },
  capabilityLabel: '3D view unavailable',
  capabilityTitle: '3D view unavailable in this browser',
  capabilityStillWorks:
    'The coaching guide, form check and targets all still work.',
  formCheckTitle: 'Form check',
  formCheckNote:
    'The modelled reference rep scored against published targets — not a measurement of you.',
  formCheckOf: ' of ',
  formCheckMet: ' targets met by the reference rep',
  formCheckMatches: 'Matches target',
  modelValueMissing: 'Model value unavailable',
  modelValueLoading: 'Loading model value…',
  guideTitle: 'Coaching guide',
  guideClose: 'Close',
  guideSections: 'Guide sections',
  guideLookFor: 'Look for',
  guideFaults: 'Faults and cues',
  metricsMetric: 'Metric',
  metricsModel: 'Model',
  metricsTarget: 'Reference or target',
  measuredSoon: 'Coming soon',
  newTab: ' (opens in a new tab)',
  sourceUsedFor: 'Used for: ',
  heatKeyTitle: 'Activation key',
  loadFetching: 'Downloading anatomy ',
  loadMb: ' MB',
  loadDecoding: 'Unpacking',
  loadBuilding: 'Building model',
  loadEngine: 'Loading 3D engine',
  loadScene: 'Building 3D model',
  loadReady: '3D model ready',
  loadFetchingLabel: 'Downloading anatomy',
  retry: 'Retry',
  muscleShowing: 'Showing ',
  muscleTitle: 'Muscle detail',
  musclePrompt:
    'Pick a muscle from the list to see what it does in a squat and how hard it is working at this depth.',
  muscleAt: ' at ',
  muscleDepth: '% depth, ',
  musclePeaks: 'Peaks at ',
  muscleIn: ' in the ',
  muscleClear: 'Clear selection',
  filterLabel: 'Filter muscles',
  filterPlaceholder: 'glutes, soleus, grip…',
  filterTotal: ' muscles and tendons',
  filterMatches: ' match',
  listLabel: 'Muscles by region',
  filterNone: 'No muscle matches that.',
  sceneError: {
    contextlost:
      'The browser paused the 3D view to free graphics memory. Restart it to carry on.',
    load: 'The 3D engine could not be loaded. Check your connection and reload the page.',
    offline: '3D view needs a connection the first time.',
    build: 'The 3D model could not be drawn in this browser.',
  },
  sceneRestart: 'Restart 3D view',
  sceneReload: 'Reload page',
  controlsTitle: 'Controls',
  metricsTitle: 'Metrics and targets',
  groupRep: 'Rep',
  groupView: 'View',
  show: 'Show',
  groupShare: 'Share',
  repTime: 'Rep time',
  repWaiting: 'Rep controls are ready once the model data loads.',
  repValue: '% depth, modelled',
  repDepth: '% depth · ',
  repModelled: ' — modelled',
  pause: 'Pause',
  play: 'Play',
  stepBack: 'Step back',
  stepForward: 'Step forward',
  repSeconds: ' s',
  repModelledShort: '— modelled',
  phaseJump: 'Jump to phase',
  themes: [
    { id: 'system', label: 'Auto', title: 'Follow the device setting' },
    { id: 'light', label: 'Light', title: 'Light theme' },
    { id: 'dark', label: 'Dark', title: 'Dark theme' },
  ],
  themePrefix: 'Theme: ',
  themeSwitch: '. Switch to ',
  themeLabel: 'Theme',
  wordmark: 'SPLITIQ',
  homeLink: 'Open SplitIQ',
  stageFraming: 'Modelled, not measured',
  stageLabel: '3D model',
  layersWaiting: 'Layer switches work once the 3D model is drawn.',
  layersUnavailable:
    'Layer switches need the 3D model, which is not showing here.',
  layerNames: { muscles: 'Muscles', skeleton: 'Skeleton' },
  heatmapSwitch: 'Activation heatmap',
};

describe('the squat copy (#758 §2.4)', () => {
  it('has the 105 keys pinned here, in this order, and no other', () => {
    expect(Object.keys(LITERALS)).toHaveLength(105);
    expect(Object.keys(SQUAT_COPY)).toEqual(Object.keys(LITERALS));
  });

  it.each(Object.entries(LITERALS))('%s is its literal', (key, literal) => {
    expect(SQUAT_COPY[key]).toStrictEqual(literal);
  });
});
