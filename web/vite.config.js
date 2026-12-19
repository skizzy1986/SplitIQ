import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { lingui } from '@lingui/vite-plugin';
import { VitePWA } from 'vite-plugin-pwa';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { DEFAULT_THEME } from './src/constants/themeValues.js';
import {
  DATA_RUNTIME_ROUTES,
  TOOL_CHUNK_NAME,
  TOOL_CODE_ROUTE,
  TOOL_GLOB_IGNORES,
  chunkFileNames,
} from './scripts/movementAssets.mjs';
import { HEALTH_NETWORK_ONLY_ROUTE } from './scripts/healthRoute.mjs';
import { I18N_CODE_ROUTE, I18N_GLOB_IGNORES } from './scripts/i18nChunks.mjs';
import { resolveAppBuild } from './scripts/appBuild.mjs';
import { cueCacheName, readVoiceCuesPin } from './scripts/fetch-voice-cues.mjs';
import {
  coachedCacheName,
  readCoachedSessionsPin,
} from './scripts/fetch-coached-sessions.mjs';
import {
  storyCacheName,
  readStoryPacksPin,
} from './scripts/fetch-story-packs.mjs';
import { pwaDisplayName } from './src/utils/testersBuild.js';

// The ground was written down in five places — index.html twice, two PWA
// manifests and the Android launch theme — each with a "keep in sync" comment
// and no way to enforce it (#253). It is now derived from the palette. The
// Android resource cannot be, so a unit test asserts it instead.
const GROUND = DEFAULT_THEME.bg;

const substituteGround = {
  name: 'splitiq-ground',
  transformIndexHtml: (html) => html.replaceAll('%GROUND%', GROUND),
};

// Upload source maps to Sentry only on release builds that carry an auth token
// (Vercel production). Without the token the plugin is omitted and local and CI
// builds are untouched.
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

// The release name must be IDENTICAL on both sides — the string the SDK reports
// at runtime and the string the artifacts are uploaded under. If they diverge,
// Sentry silently serves minified frames instead of failing loudly. Vite only
// exposes VITE_*-prefixed vars to client code, so Vercel's commit SHA is read
// here and injected via `define` below.
const sentryRelease =
  process.env.VITE_SENTRY_RELEASE ||
  (process.env.VERCEL_GIT_COMMIT_SHA
    ? `splitiq@${process.env.VERCEL_GIT_COMMIT_SHA}`
    : undefined);

// `vite build` sets MODE=production for every build, Vercel target included, so
// MODE alone cannot tell a preview deploy from a production one and preview
// errors would file under `production`. VERCEL_ENV is the only signal that
// distinguishes them. Same injection route as the release: read here, passed
// through `define`, because Vite only exposes VITE_*-prefixed vars to the client.
const sentryEnvironment =
  process.env.VITE_SENTRY_ENVIRONMENT || process.env.VERCEL_ENV || undefined;

// The org is EU-region. @sentry/vite-plugin defaults to sentry.io and will not
// find splitiq-29 without this.
const sentryUrl = process.env.SENTRY_URL || 'https://de.sentry.io';

// The movement tools' own JS — each tool's React chunk, the anatomy scene,
// three.js and the decode workers — is named anatomy-*, so the service worker
// can leave it out of the precache by name and the Android build can strip it
// by name. The rules, and every tool data file, are registered once in
// scripts/movementAssets.mjs, where they are unit-tested;
// check-bundle-size.mjs asserts the build obeyed them.

// Each key is present only when its value exists. `define` is a literal text
// substitution that also applies under Vitest, where a defined key would defeat
// the vi.stubEnv() the sentry tests rely on.
const sentryDefine = {
  ...(sentryRelease
    ? { 'import.meta.env.VITE_SENTRY_RELEASE': JSON.stringify(sentryRelease) }
    : {}),
  ...(sentryEnvironment
    ? {
        'import.meta.env.VITE_SENTRY_ENVIRONMENT':
          JSON.stringify(sentryEnvironment),
      }
    : {}),
};

const pwaName = pwaDisplayName(process.env);

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    lingui({ macroTransform: true }),
    substituteGround,
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // The movement tools' data files (the squat's 2.2 MB anatomy stream
        // and its manifest, and every other registered file) are not
        // precached: every installed dashboard would download them on update
        // for pages most of them never open. The extensions already sit
        // outside globPatterns; the ignore makes that a decision, not an
        // accident. They are cached on first use instead, one runtime cache
        // per group (DATA_RUNTIME_ROUTES below).
        //
        // The tools' JS is excluded the same way (#382 PR2): with three.js it
        // is ~150 KB gzip that every installed dashboard would fetch on each
        // update. It is cached on first use (squat-code, TOOL_CODE_ROUTE).
        //
        // A translated catalog (i18n-*) likewise: only a visitor who chose
        // that language fetches it, and it is cached on first use (i18n-code).
        globIgnores: TOOL_GLOB_IGNORES.concat(I18N_GLOB_IGNORES),
        runtimeCaching: [
          ...DATA_RUNTIME_ROUTES,
          {
            // Voice cue clips (#785): fetched at build time into
            // public/audio/cues, never precached (every installed app would
            // download 15 MiB on each update), cached on first use. The index
            // is cached with them, so the cache is named after the bank's tag
            // in scripts/voice-cues.json: a new bank gets a new cache.
            urlPattern: /\/audio\/cues\/.*\.(mp3|json)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: cueCacheName(readVoiceCuesPin().tag),
              expiration: { maxEntries: 800 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Coached-session clips (#983): fetched at build time into
            // public/audio/coached, never precached, cached on first use in
            // its own cache so cues-v1 stays untouched.
            urlPattern: /\/audio\/coached\/.*\.(mp3|json)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: coachedCacheName(readCoachedSessionsPin().tag),
              expiration: { maxEntries: 80 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Story-session clips (#987): fetched at build time into
            // public/audio/story, never precached, cached on first use in
            // its own cache so cues-v1 and coached stay untouched.
            urlPattern: /\/audio\/story\/.*\.(mp3|json)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: storyCacheName(readStoryPacksPin().tag),
              expiration: { maxEntries: 80 },
              cacheableResponse: { statuses: [200] },
            },
          },
          TOOL_CODE_ROUTE,
          I18N_CODE_ROUTE,
          // Supabase REST is not cached. The old NetworkFirst pattern matched
          // mid-URL, so Workbox ignored it on the cross-origin host
          // (workbox-routing 7.4.1 RegExpRoute: the match must start at index
          // 0). Anchoring it would cache authenticated rows, and nothing
          // clears Cache Storage on sign-out — why the health route below is
          // NetworkOnly.
          HEALTH_NETWORK_ONLY_ROUTE,
        ],
      },
      manifest: {
        name: pwaName,
        short_name: pwaName,
        description: 'A training app where the movements explain themselves.',
        theme_color: GROUND,
        background_color: GROUND,
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
    // Keep last so it sees the final built assets. No-op without an auth token.
    ...(uploadSourceMaps
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            url: sentryUrl,
            ...(sentryRelease ? { release: { name: sentryRelease } } : {}),
          }),
        ]
      : []),
  ],
  base: './',
  // Makes the computed release and environment visible to utils/sentry.js. The
  // release must match what the plugin uploaded under, or Sentry serves
  // minified frames without erroring.
  define: {
    __APP_BUILD__: JSON.stringify(resolveAppBuild({ command })),
    ...sentryDefine,
  },
  // 'hidden' emits source maps for Sentry upload without referencing them from
  // the shipped bundles, so production source stays out of the browser.
  //
  // `manifest` emits dist/.vite/manifest.json, which is how
  // scripts/check-bundle-size.mjs tells the entry chunk from the lazy ones. It
  // is the only source that distinguishes a STATIC import (ships on first
  // paint) from a DYNAMIC one (does not) — filenames cannot, and guessing
  // would make the budget a fiction. Build metadata only; nothing imports it.
  build: {
    sourcemap: uploadSourceMaps ? 'hidden' : false,
    manifest: true,
    rolldownOptions: { output: { chunkFileNames } },
  },
  // Every worker this build emits is a movement tool's decode worker, so
  // EVERY worker gets the anatomy- prefix. A future dashboard worker would be
  // named anatomy-* too — left out of the precache and stripped from the APK
  // by ci-android.yml. `npm run size` catches it: its prefix invariant fails
  // when an anatomy-* file is reachable from the dashboard. Give such a
  // worker its own naming before adding it.
  worker: {
    rolldownOptions: {
      output: { entryFileNames: TOOL_CHUNK_NAME },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.js'],
    // Every render gets Lingui's provider without editing a test file. Exact
    // match only: src/test/rtl.js reaches the real package by its file path.
    alias: [
      {
        find: /^@testing-library\/react$/,
        replacement: fileURLToPath(
          new URL('./src/test/rtl.js', import.meta.url)
        ),
      },
    ],
    // Playwright E2E specs live in e2e/ and must not be collected by Vitest.
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    // JUnit XML is the only format Sentry Test Analytics ingests. `default`
    // is kept first so local and CI console output is unchanged.
    reporters: ['default', 'junit'],
    outputFile: { junit: './test-results/junit.xml' },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'json'],
      // Make scope explicit. Without `include` + `all`, v8 only counts files a
      // test happens to import, so the untested monolith is invisible and the
      // gate passes by accident. `all: true` counts every in-scope src file.
      all: true,
      include: ['src/**'],
      // Excluded from the coverage denominator (documented why each is here).
      // The former monolith (now App.jsx) is fully included in coverage; each
      // extraction PR removes the file(s) it extracts from this list in the
      // same PR, so a file cannot leave `exclude` without hitting threshold.
      //  - StrengthLogger.jsx: large untested component, extraction tracked (#79).
      //  - main.jsx: auth/bootstrap entry point, not unit-testable in jsdom.
      //  - constants/**: pure data tables — no logic to cover; counting them
      //    only distorts the denominator.
      //  - test-setup.js: the test harness itself.
      //  - squat/assets/**: the squat tool's extracted data and its licence —
      //    no code (the .bin and .md are not even parseable as JS).
      //  - anatomy/scene/**: needs a real WebGL context, which jsdom has not;
      //    exercised by e2e/squat.spec.js. All of its maths lives in the
      //    fully tested anatomy/utils, and its lifecycle is driven through
      //    the loadScene seam in the hook tests.
      exclude: [
        'src/StrengthLogger.jsx',
        'src/main.jsx',
        'src/constants/**',
        'src/test-setup.js',
        'src/squat/assets/**',
        'src/anatomy/scene/**',
        // Test data, not code: all:true would otherwise count the posing
        // fixture (a .json under src/) as 0%-covered source.
        'src/**/__tests__/fixtures/**',
      ],
      // Baseline measured 2026-06-29 after making scope explicit (was passing
      // by accident at ~74% because only test-imported files counted). These
      // are the honest starting numbers — RATCHET THEM UP as each extraction
      // PR removes a file from `exclude` and lands its tests. Never lower them.
      //   measured: lines 48.98 / functions 46.81 / branches 40.38
      thresholds: {
        // Global floor — ratcheted up as extractions land tests (measured
        // lines 88.96 / functions 83.21 / branches 80.65 on 2026-08-25, after
        // Phase B's five mobile destinations landed with useHashRoute,
        // MobileToday, MobileApp and tsbBand tests; ~4 points headroom for
        // denominator drift, same margin as the 2026-08-22 ratchet which read
        // lines 84.31 / functions 79.33 / branches 76.31 and set 80/75/72).
        // Ratcheted 2026-11-04 (squat PR2a, #382): measured lines 93.16 /
        // functions 88.95 / branches 84.12, set ~4–5 points under, same
        // margin as the ratchets above.
        // Ratcheted again 2026-11-05 (squat PR2b-i, #401): measured lines
        // 93.6 / functions 89.7 / branches 85.1. Same ~4-5 point margin.
        lines: 89,
        functions: 85,
        branches: 80,
        // Commercial-baseline gate (80/80/70) for new/extracted code, applied
        // per-file as it lands. The global floor above ratchets toward this as
        // the monolith is decomposed and its exclusions fall away.
        'src/utils/sentry.js': { lines: 80, functions: 80, branches: 70 },
        'src/utils/queryErrorHandlers.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/utils/dateFormat.js': { lines: 80, functions: 80, branches: 70 },
        'src/hooks/useBpReadings.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/useLabResults.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/useInjuries.js': { lines: 80, functions: 80, branches: 70 },
        'src/utils/healthRecords.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/components/HealthRecordCard.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/utils/ergTrend.js': { lines: 80, functions: 80, branches: 70 },
        // #422 rewrote most of ErgView; pinned at its measured coverage after
        // the slice (94.33 / 90.9 / 89.65), rounded down (2026-11-13).
        'src/views/ErgView.jsx': { lines: 94, functions: 90, branches: 89 },
        'src/utils/invalidateSessionQueries.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/utils/sessionStatus.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/useSessions.js': { lines: 80, functions: 80, branches: 70 },
        'src/hooks/useTSSHistory.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/useErgSessions.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/components/ErrorFallback.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/components/WorkoutItem.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/components/LoadTooltip.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/components/LogEntry.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/views/StrengthView.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/views/MobilityView.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/utils/liftSeries.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/useLiftHistory.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/views/OverviewView.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/views/CalendarView.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/useSplashGate.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/useInitialDataReady.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/hooks/usePrefersReducedMotion.js': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        'src/utils/splashCss.js': { lines: 80, functions: 80, branches: 70 },
        'src/components/SplashScreen.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
        // The 3D model's posing, colour and camera maths — pure functions,
        // fixture-tested against the source page. Measured 2026-11-04: lines
        // 99.69 / functions 100 / branches 96.73.
        'src/anatomy/utils/**': { lines: 95, functions: 95, branches: 90 },
        // The movement configs (R12, #440): plain data assembled from
        // constants, so every line runs on import.
        'src/movements/**': { lines: 100 },
        // Extracted from main.jsx so the boot decision is testable. main.jsx
        // itself stays excluded — it is bootstrap only now.
        'src/AuthGate.jsx': { lines: 80, functions: 80, branches: 70 },
        // The Android PM5 list (#696): new code, commercial baseline.
        'src/services/pm5Scan.js': { lines: 80, functions: 80, branches: 70 },
        'src/utils/pm5Monitors.js': { lines: 80, functions: 80, branches: 70 },
        'src/components/PM5Picker.jsx': {
          lines: 80,
          functions: 80,
          branches: 70,
        },
      },
    },
  },
}));
