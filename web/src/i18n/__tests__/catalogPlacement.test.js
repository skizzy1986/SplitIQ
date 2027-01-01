// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import linguiConfig, { VIEWS_SOURCES } from '../../../lingui.config.js';
import { TOOL_DIRS } from '../../../scripts/movementAssets.mjs';

// A file whose messages are not in VIEWS_SOURCES is extracted into the boot
// catalog (src/locales/en.po), which AuthGate loads on first paint, where the
// entry budget has almost no room. A translated view that someone forgets to
// list therefore grows the entry bundle silently. This pins the split: every
// file that writes messages is either listed or named below.

// The boot catalog's legitimate sources: everything a visitor can see before
// the lazy shells' chunk arrives (login, splash, the mobile tab names). Adding
// a file here puts its words on first paint, so it needs a reason.
const BOOT_ALLOWLIST = [
  'src/AuthGate.jsx', // login, sign-out, install prompt
  'src/components/SplashScreen.jsx',
  'src/constants/destinations.js', // mobile tab names
  'src/utils/authError.js',
  // The testers' invite sign-up form, reached from the login screen (#791).
  'src/components/InviteSignupForm.jsx',
  // Not first-paint screens: they are here only because they are not yet in
  // VIEWS_SOURCES (four short strings between them). Move them, don't add more.
  'src/views/ErgView.jsx',
  'src/views/StrengthView.jsx',
  'src/views/mobile/MobileStrength.jsx',
];

// The movement tools and the anatomy runtime have their own catalogs
// (src/squat/locales, src/row/locales), never the dashboard's.
const OWN_CATALOG = [
  'src/squat/',
  'src/row/',
  'src/tool/',
  'src/anatomy/',
  'src/movements/',
];
// Matches what extraction reads: a macro import. A commented-out import
// false-positives loudly, which is the safe direction; do not loosen it.
const MACRO_IMPORT = /from\s+['"]@lingui\/(?:core|react)\/macro['"]/;

// The lazy Coached Sessions catalog (src/locales/coached, #983): its sources
// load with the lazy Coached Sessions module on phone Train, not on first
// paint and not with the views catalog. A source counts as placed there only
// when lingui.config.js extracts it into that catalog AND excludes it from
// both the boot catalog and the views catalog; otherwise it is still unlisted.
const COACHED_CATALOG = '<rootDir>/src/locales/coached/{locale}';
const STORY_CATALOG = '<rootDir>/src/locales/story/{locale}';
// The lazy Concept2 Logbook catalog (src/locales/concept2, #1002), on the
// same terms.
const CONCEPT2_CATALOG = '<rootDir>/src/locales/concept2/{locale}';
const rooted = (f) => '<rootDir>/' + f;
function lazyCatalogSources(catalogPath, config = linguiConfig) {
  const { catalogs } = config;
  const cat = catalogs.find((c) => c.path === catalogPath);
  if (!cat) return [];
  const boot = catalogs.find(
    (c) => c.path === '<rootDir>/src/locales/{locale}'
  );
  const views = catalogs.find(
    (c) => c.path === '<rootDir>/src/locales/views/{locale}'
  );
  return (cat.include ?? [])
    .filter((f) => f.startsWith('<rootDir>/'))
    .map((f) => f.slice('<rootDir>/'.length))
    .filter(
      (f) =>
        (boot?.exclude ?? []).includes(rooted(f)) &&
        !(views?.include ?? []).includes(rooted(f))
    );
}
const coachedSources = (config = linguiConfig) =>
  lazyCatalogSources(COACHED_CATALOG, config);
const storySources = (config = linguiConfig) =>
  lazyCatalogSources(STORY_CATALOG, config);
const concept2Sources = (config = linguiConfig) =>
  lazyCatalogSources(CONCEPT2_CATALOG, config);

// messageFiles: files that import a Lingui macro, so extraction reads them.
// allFiles: every source file. A VIEWS_SOURCES entry may use Lingui without
// writing messages (LoadTooltip reads the locale), so for that list only a
// moved or deleted file counts as stale.
function catalogPlacement({
  messageFiles,
  allFiles,
  viewsSources,
  bootAllowlist,
  lazySources = [],
}) {
  const files = new Set(messageFiles);
  const all = new Set(allFiles);
  const views = new Set(viewsSources);
  const boot = new Set(bootAllowlist);
  const lazy = new Set(lazySources);
  return {
    unlisted: messageFiles.filter(
      (f) => !views.has(f) && !boot.has(f) && !lazy.has(f)
    ),
    staleLazy: lazySources.filter(
      (f) => !files.has(f) || views.has(f) || boot.has(f)
    ),
    staleViews: viewsSources.filter((f) => !all.has(f)),
    staleBoot: bootAllowlist.filter((f) => !files.has(f) || views.has(f)),
  };
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : walk(p);
    return /\.(js|jsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
}

function sourceFiles() {
  // web/, from this file, so the test does not depend on where vitest runs.
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  return walk(join(root, 'src'))
    .map((p) => relative(root, p).split(sep).join('/'))
    .filter((f) => !OWN_CATALOG.some((d) => f.startsWith(d)))
    .sort()
    .map((path) => ({
      path,
      writesMessages: MACRO_IMPORT.test(readFileSync(join(root, path), 'utf8')),
    }));
}

describe('dashboard catalog placement', () => {
  it('lists every file that writes messages in VIEWS_SOURCES or the boot allowlist', () => {
    const files = sourceFiles();
    const messageFiles = files
      .filter((f) => f.writesMessages)
      .map((f) => f.path);
    // The walker must see real message files, not just a non-empty list.
    for (const known of [
      'src/AuthGate.jsx',
      'src/views/ErgLiveView.jsx',
      'src/components/WorkoutTarget.jsx',
      'src/views/mobile/MobileTrain.jsx',
    ])
      expect(messageFiles).toContain(known);
    expect(
      catalogPlacement({
        messageFiles,
        allFiles: files.map((f) => f.path),
        viewsSources: VIEWS_SOURCES,
        bootAllowlist: BOOT_ALLOWLIST,
        lazySources: [
          ...coachedSources(),
          ...storySources(),
          ...concept2Sources(),
        ],
      })
    ).toEqual({
      unlisted: [],
      staleViews: [],
      staleBoot: [],
      staleLazy: [],
    });
  });

  it('includes the erg path Train hands the screen to', () => {
    for (const f of [
      'src/views/ErgLiveView.jsx',
      'src/components/WorkoutTarget.jsx',
      'src/constants/pm5ErrorMessages.js',
      'src/utils/durationLabel.js',
    ]) {
      expect(VIEWS_SOURCES).toContain(f);
    }
  });
});

describe("the movement tools' catalogs", () => {
  const DASHBOARD_CATALOG = '<rootDir>/src/locales/{locale}';
  const { catalogs } = linguiConfig;
  const dashboard = catalogs.find((c) => c.path === DASHBOARD_CATALOG);

  // The build names a chunk a tool's by these folders (TOOL_DIRS), so a
  // folder Lingui treats as the dashboard's would put a tool's words in the
  // dashboard's catalog, or the reverse.
  it("OWN_CATALOG equals the registry's src tool dirs", () => {
    expect(OWN_CATALOG).toEqual(
      TOOL_DIRS.filter((d) => d.startsWith('/src/')).map((d) => d.slice(1))
    );
  });

  it('every own-catalog dir is in a non-dashboard Lingui catalog and excluded from the dashboard catalog', () => {
    expect(dashboard).toBeDefined();
    for (const dir of OWN_CATALOG) {
      const folder = `<rootDir>/${dir.replace(/\/$/, '')}`;
      const owners = catalogs.filter(
        (c) => c !== dashboard && c.include.includes(folder)
      );
      expect(
        owners.map((c) => c.path),
        dir
      ).toHaveLength(1);
      expect(owners[0].path, dir).not.toMatch(/^<rootDir>\/src\/locales\//);
      expect(dashboard.exclude, dir).toContain(`${folder}/**`);
    }
  });
});

describe('catalogPlacement', () => {
  const base = {
    messageFiles: ['src/a.jsx', 'src/b.jsx'],
    allFiles: ['src/a.jsx', 'src/b.jsx', 'src/c.jsx'],
    viewsSources: ['src/a.jsx'],
    bootAllowlist: ['src/b.jsx'],
  };

  it('passes when every file is placed exactly once', () => {
    expect(catalogPlacement(base)).toEqual({
      unlisted: [],
      staleViews: [],
      staleBoot: [],
      staleLazy: [],
    });
  });

  it('fails a newly added file that is in neither list', () => {
    expect(
      catalogPlacement({
        ...base,
        messageFiles: [...base.messageFiles, 'src/views/New.jsx'],
      }).unlisted
    ).toEqual(['src/views/New.jsx']);
  });

  it('fails a boot allowlist entry whose file no longer writes messages', () => {
    expect(
      catalogPlacement({ ...base, messageFiles: ['src/a.jsx'] }).staleBoot
    ).toEqual(['src/b.jsx']);
  });

  it('fails a boot allowlist entry that has moved to VIEWS_SOURCES', () => {
    expect(
      catalogPlacement({ ...base, viewsSources: ['src/a.jsx', 'src/b.jsx'] })
        .staleBoot
    ).toEqual(['src/b.jsx']);
  });

  it('fails a VIEWS_SOURCES entry whose file is gone', () => {
    expect(
      catalogPlacement({ ...base, viewsSources: ['src/a.jsx', 'src/gone.jsx'] })
        .staleViews
    ).toEqual(['src/gone.jsx']);
  });
});

describe('the lazy Coached Sessions catalog', () => {
  const COACHED = 'src/components/train/CoachedSessions.jsx';

  it('places CoachedSessions.jsx in the lazy coached catalog, not views or boot', () => {
    expect(coachedSources()).toEqual([COACHED]);
    expect(VIEWS_SOURCES).not.toContain(COACHED);
    expect(BOOT_ALLOWLIST).not.toContain(COACHED);
  });

  it('does not place a coached source that the boot catalog still extracts', () => {
    const catalogs = linguiConfig.catalogs.map((c) =>
      c.path === '<rootDir>/src/locales/{locale}'
        ? { ...c, exclude: c.exclude.filter((e) => e !== rooted(COACHED)) }
        : c
    );
    expect(coachedSources({ catalogs })).toEqual([]);
  });

  it('does not place a coached source that the views catalog also extracts', () => {
    const catalogs = linguiConfig.catalogs.map((c) =>
      c.path === '<rootDir>/src/locales/views/{locale}'
        ? { ...c, include: [...c.include, rooted(COACHED)] }
        : c
    );
    expect(coachedSources({ catalogs })).toEqual([]);
  });

  it('fails a lazy source that is also in VIEWS_SOURCES or the boot allowlist', () => {
    const base = {
      messageFiles: ['src/a.jsx', 'src/b.jsx', 'src/c.jsx'],
      allFiles: ['src/a.jsx', 'src/b.jsx', 'src/c.jsx'],
      viewsSources: ['src/a.jsx'],
      bootAllowlist: ['src/b.jsx'],
    };
    expect(
      catalogPlacement({ ...base, lazySources: ['src/c.jsx', 'src/a.jsx'] })
        .staleLazy
    ).toEqual(['src/a.jsx']);
    expect(
      catalogPlacement({ ...base, lazySources: ['src/gone.jsx'] }).staleLazy
    ).toEqual(['src/gone.jsx']);
  });

  it('still fails a new message file that is in no list', () => {
    expect(
      catalogPlacement({
        messageFiles: ['src/a.jsx', 'src/views/New.jsx', COACHED],
        allFiles: ['src/a.jsx', 'src/views/New.jsx', COACHED],
        viewsSources: ['src/a.jsx'],
        bootAllowlist: [],
        lazySources: [COACHED],
      }).unlisted
    ).toEqual(['src/views/New.jsx']);
  });
});

describe('the lazy Story Sessions catalog', () => {
  const STORY = 'src/components/train/StorySessions.jsx';
  const CAPTIONS = 'src/live-erg/StoryCaptions.jsx';

  it('places StorySessions.jsx and StoryCaptions.jsx in the lazy story catalog, not views or boot', () => {
    expect(storySources()).toEqual([STORY, CAPTIONS]);
    expect(VIEWS_SOURCES).not.toContain(STORY);
    expect(VIEWS_SOURCES).not.toContain(CAPTIONS);
    expect(BOOT_ALLOWLIST).not.toContain(STORY);
    expect(BOOT_ALLOWLIST).not.toContain(CAPTIONS);
  });

  it('does not place a story source that the boot catalog still extracts', () => {
    const catalogs = linguiConfig.catalogs.map((c) =>
      c.path === '<rootDir>/src/locales/{locale}'
        ? { ...c, exclude: c.exclude.filter((e) => e !== rooted(STORY)) }
        : c
    );
    expect(storySources({ catalogs })).toEqual([CAPTIONS]);
  });
});

describe('the lazy Concept2 Logbook catalog', () => {
  const PANEL = 'src/components/Concept2ConnectPanel.jsx';
  const CONTROL = 'src/components/Concept2PushControl.jsx';
  const CALLBACK = 'src/utils/concept2Callback.js';

  it('places the panel, the push control and the callback messages in the lazy concept2 catalog, not views or boot', () => {
    expect(concept2Sources()).toEqual([PANEL, CONTROL, CALLBACK]);
    for (const f of [PANEL, CONTROL, CALLBACK]) {
      expect(VIEWS_SOURCES).not.toContain(f);
      expect(BOOT_ALLOWLIST).not.toContain(f);
    }
  });

  it('does not place a concept2 source that the boot catalog still extracts', () => {
    const catalogs = linguiConfig.catalogs.map((c) =>
      c.path === '<rootDir>/src/locales/{locale}'
        ? { ...c, exclude: c.exclude.filter((e) => e !== rooted(PANEL)) }
        : c
    );
    expect(concept2Sources({ catalogs })).toEqual([CONTROL, CALLBACK]);
  });

  it('does not place a concept2 source that the views catalog also extracts', () => {
    const catalogs = linguiConfig.catalogs.map((c) =>
      c.path === '<rootDir>/src/locales/views/{locale}'
        ? { ...c, include: [...c.include, rooted(CONTROL)] }
        : c
    );
    expect(concept2Sources({ catalogs })).toEqual([PANEL, CALLBACK]);
  });

  // App.jsx and MobileApp.jsx route a Concept2 return to Settings from
  // first paint; they reach only the message-free URL half.
  it('keeps the shells on the message-free URL helpers', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
    for (const shell of ['src/App.jsx', 'src/views/mobile/MobileApp.jsx']) {
      const text = readFileSync(join(root, shell), 'utf8');
      expect(text, shell).toContain('utils/concept2Return.js');
      expect(text, shell).not.toMatch(
        /concept2Callback\.js|Concept2ConnectPanel|i18n\/concept2/
      );
    }
    const ret = readFileSync(join(root, 'src/utils/concept2Return.js'), 'utf8');
    expect(MACRO_IMPORT.test(ret)).toBe(false);
  });
});
