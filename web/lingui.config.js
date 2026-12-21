import { defineConfig } from '@lingui/cli';
import { formatter } from '@lingui/format-po';

// The dashboard's settled views (i18n Phase 2a). Their words live in a second
// dashboard catalog, loaded by the lazy shells (App.jsx, MobileApp.jsx) through
// src/i18n/views.js, so none of them sit on first paint. Every other dashboard
// file stays in the boot catalog, which AuthGate imports statically. A file is
// in exactly one of the two: listed here, or not.
export const VIEWS_SOURCES = [
  'src/App.jsx',
  'src/utils/stravaStatus.js',
  'src/utils/stravaCallback.js',
  'src/utils/stravaDisconnect.js',
  'src/views/SettingsView.jsx',
  'src/views/mobile/MobileSettings.jsx',
  // Voice cues switch, voice choice and test cue (#785).
  'src/views/mobile/VoiceCuesLabs.jsx',
  'src/components/StravaConnectPanel.jsx',
  'src/components/ThemeControl.jsx',
  // Settings > Training and the strap question after the first-run guide (#819).
  'src/views/TrainingSettingsSection.jsx',
  'src/views/TrainingPathPrompt.jsx',
  'src/components/TrainingPathChoice.jsx',
  'src/components/BirthYearForm.jsx',
  // Testers' change-password form, Settings > Password (#792).
  'src/components/ChangePasswordPanel.jsx',
  'src/views/OverviewView.jsx',
  'src/views/CalendarView.jsx',
  'src/views/PlanView.jsx',
  'src/views/LogView.jsx',
  'src/views/RecoveryView.jsx',
  'src/components/LogEntry.jsx',
  'src/components/LogSessionForm.jsx',
  'src/components/WorkoutItem.jsx',
  'src/components/LoadTooltip.jsx',
  'src/components/HealthRecordCard.jsx',
  'src/views/mobile/MobileToday.jsx',
  'src/views/mobile/MobileTrain.jsx',
  'src/views/mobile/MobileProgress.jsx',
  'src/views/mobile/MobileAnalytics.jsx',
  'src/views/mobile/MobileSessionLog.jsx',
  'src/views/mobile/MobileRecovery.jsx',
  'src/components/mobile/MobileTopBar.jsx',
  'src/components/mobile/SessionExitBar.jsx',
  'src/utils/trainingLoad.js',
  'src/utils/recoveryAnalytics.js',
  'src/utils/healthRecords.js',
  'src/constants/srpeGuideMessages.js',
  'src/views/SessionView.jsx',
  'src/components/session/SessionSummary.jsx',
  'src/components/session/SessionTrace.jsx',
  'src/components/session/TraceTooltip.jsx',
  'src/components/session/ZoneBar.jsx',
  'src/components/session/ProvenanceNote.jsx',
  'src/components/session/SessionState.jsx',
  'src/components/session/zoneLabels.js',
  'src/components/session/sourceCopy.js',
  'src/components/session/RangeSummary.jsx',
  'src/components/session/SplitsTable.jsx',
  'src/components/session/MoreDetail.jsx',
  // Localisation PR 2: the erg path Train hands the screen to.
  'src/views/ErgLiveView.jsx',
  // The in-session mute for the voice cues (#785).
  'src/live-erg/CueMuteButton.jsx',
  'src/components/WorkoutTarget.jsx',
  'src/constants/pm5ErrorMessages.js',
  'src/utils/durationLabel.js',
  // The Android PM5 list ErgLiveView shows (#696).
  'src/components/PM5Picker.jsx',
  // Planning an interval workout before the PM5 connects (#774).
  'src/live-erg/LiveErgSession.jsx',
  'src/live-erg/PM5SendPanel.jsx',
  'src/live-erg/IntervalBuilder.jsx',
  'src/constants/pm5SendMessages.js',
  // Progress within an interval on the live screen (#881).
  'src/live-erg/IntervalProgress.jsx',
  // The phone shell's pane-load error (#857).
  'src/views/mobile/MobileApp.jsx',
];

const rooted = (f) => `<rootDir>/${f}`;

// Concept2 Logbook push's words (#1002): the Settings panel, its callback
// notice and the per-session control. A lazy catalog of their own, registered
// by src/i18n/concept2.js when one of them loads, so none of them sit on first
// paint (the Coached and Story Sessions pattern, #983, #987).
export const CONCEPT2_SOURCES = [
  'src/components/Concept2ConnectPanel.jsx',
  'src/components/Concept2PushControl.jsx',
  'src/utils/concept2Callback.js',
];

// One catalog per product (and the dashboard split in two, above), so a
// dashboard visitor never downloads /squat's words and the reverse.
export default defineConfig({
  sourceLocale: 'en',
  locales: ['en', 'es'],
  fallbackLocales: { default: 'en' },
  // File origins stay for the translator; line numbers go, or any edit above
  // a message would make the catalog stale and fail `lingui check sync` in CI.
  format: formatter({ lineNumbers: false }),
  catalogs: [
    {
      path: '<rootDir>/src/squat/locales/{locale}',
      include: [
        '<rootDir>/src/squat',
        '<rootDir>/src/tool',
        '<rootDir>/src/anatomy',
        '<rootDir>/src/movements',
      ],
    },
    {
      // /row's own words (#756), so neither tool downloads the other's.
      path: '<rootDir>/src/row/locales/{locale}',
      include: ['<rootDir>/src/row'],
    },
    {
      path: '<rootDir>/src/locales/views/{locale}',
      include: VIEWS_SOURCES.map(rooted),
    },
    {
      // Coached Sessions' words (#983), loaded lazily with the Coached
      // Sessions module on phone Train, so they stay out of first paint.
      path: '<rootDir>/src/locales/coached/{locale}',
      include: ['<rootDir>/src/components/train/CoachedSessions.jsx'],
    },
    {
      // Story Sessions' words (#987), loaded lazily with Story Sessions
      // and the live screen, so they stay out of first paint.
      path: '<rootDir>/src/locales/story/{locale}',
      include: [
        '<rootDir>/src/components/train/StorySessions.jsx',
        '<rootDir>/src/live-erg/StoryCaptions.jsx',
      ],
    },
    {
      // Concept2 Logbook push's words (#1002), loaded lazily with its panel
      // and push control, so they stay out of first paint.
      path: '<rootDir>/src/locales/concept2/{locale}',
      include: CONCEPT2_SOURCES.map(rooted),
    },
    {
      path: '<rootDir>/src/locales/{locale}',
      include: ['<rootDir>/src'],
      exclude: [
        '<rootDir>/src/squat/**',
        '<rootDir>/src/row/**',
        '<rootDir>/src/tool/**',
        '<rootDir>/src/anatomy/**',
        '<rootDir>/src/movements/**',
        '**/__tests__/**',
        '**/*.test.*',
        '<rootDir>/src/components/train/CoachedSessions.jsx',
        '<rootDir>/src/components/train/StorySessions.jsx',
        '<rootDir>/src/live-erg/StoryCaptions.jsx',
        ...CONCEPT2_SOURCES.map(rooted),
        ...VIEWS_SOURCES.map(rooted),
      ],
    },
  ],
});
