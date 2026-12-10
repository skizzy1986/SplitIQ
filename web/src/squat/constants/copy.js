// The page's own words, by role, so the shell (src/tool/) carries none of the
// squat's copy and the prose scan covers them (#758 D10). Moved verbatim.
import {
  HEAT_OTHERS,
  HEAT_TENDONS,
  STALE_LINK,
  STRAIN_TITLE,
} from './activationBands.js';

export const SQUAT_COPY = Object.freeze({
  // Read by ToolApp.jsx and the shell hooks.
  staleLink: STALE_LINK,
  // ToolApp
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
  // StrainPanel
  strainTitle: STRAIN_TITLE,
  heatTendons: HEAT_TENDONS,
  heatOthers: HEAT_OTHERS,
  // CameraControls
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
  // CapabilityNotice. Source page wording for the first two; the worker one
  // is new because the tool now unpacks off the main thread.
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
  // FormCheck
  formCheckTitle: 'Form check',
  formCheckNote:
    'The modelled reference rep scored against published targets — not a measurement of you.',
  formCheckOf: ' of ',
  formCheckMet: ' targets met by the reference rep',
  formCheckMatches: 'Matches target',
  modelValueMissing: 'Model value unavailable',
  modelValueLoading: 'Loading model value…',
  // GuideDialog
  guideTitle: 'Coaching guide',
  guideClose: 'Close',
  guideSections: 'Guide sections',
  // GuidePanes
  guideLookFor: 'Look for',
  guideFaults: 'Faults and cues',
  metricsMetric: 'Metric',
  metricsModel: 'Model',
  metricsTarget: 'Reference or target',
  measuredSoon: 'Coming soon',
  newTab: ' (opens in a new tab)',
  sourceUsedFor: 'Used for: ',
  // HeatmapLegend
  heatKeyTitle: 'Activation key',
  // LoadStatus
  loadFetching: 'Downloading anatomy ',
  loadMb: ' MB',
  loadDecoding: 'Unpacking',
  loadBuilding: 'Building model',
  loadEngine: 'Loading 3D engine',
  loadScene: 'Building 3D model',
  loadReady: '3D model ready',
  loadFetchingLabel: 'Downloading anatomy',
  retry: 'Retry',
  // MuscleCard
  muscleShowing: 'Showing ',
  muscleTitle: 'Muscle detail',
  musclePrompt:
    'Pick a muscle from the list to see what it does in a squat and how hard it is working at this depth.',
  muscleAt: ' at ',
  muscleDepth: '% depth, ',
  musclePeaks: 'Peaks at ',
  muscleIn: ' in the ',
  muscleClear: 'Clear selection',
  // MuscleList
  filterLabel: 'Filter muscles',
  filterPlaceholder: 'glutes, soleus, grip…',
  filterTotal: ' muscles and tendons',
  filterMatches: ' match',
  listLabel: 'Muscles by region',
  filterNone: 'No muscle matches that.',
  // SceneError
  sceneError: {
    contextlost:
      'The browser paused the 3D view to free graphics memory. Restart it to carry on.',
    load: 'The 3D engine could not be loaded. Check your connection and reload the page.',
    offline: '3D view needs a connection the first time.',
    build: 'The 3D model could not be drawn in this browser.',
  },
  sceneRestart: 'Restart 3D view',
  sceneReload: 'Reload page',
  // StageControls
  controlsTitle: 'Controls',
  metricsTitle: 'Metrics and targets',
  groupRep: 'Rep',
  groupView: 'View',
  show: 'Show',
  groupShare: 'Share',
  repTime: 'Rep time',
  // TimeControls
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
  // ToolHeader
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
  // ToolStage
  stageFraming: 'Modelled, not measured',
  stageLabel: '3D model',
  // ViewOptions
  layersWaiting: 'Layer switches work once the 3D model is drawn.',
  layersUnavailable:
    'Layer switches need the 3D model, which is not showing here.',
  layerNames: { muscles: 'Muscles', skeleton: 'Skeleton' },
  heatmapSwitch: 'Activation heatmap',
});
