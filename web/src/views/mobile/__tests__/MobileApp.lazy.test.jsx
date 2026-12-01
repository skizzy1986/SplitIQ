import React from 'react';
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// #857: the four panes leave phone first load. A mock's factory runs only
// when something imports the module, so each spy records exactly when the
// shell asks for that pane's chunk. vi.resetModules() before each render
// makes every test a fresh first load.
const mocks = vi.hoisted(() => ({
  settings: vi.fn(),
  train: vi.fn(),
  progress: vi.fn(),
  body: vi.fn(),
  gate: null,
  fail: null,
  captureError: vi.fn(),
  async pane(key, text) {
    this[key]();
    if (this.fail === key) throw new Error(`chunk for ${key} failed`);
    if (this.gate?.key === key) await this.gate.promise;
    return { default: () => text };
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: () => Promise.resolve({ remove() {} }),
    minimizeApp() {},
  },
}));
vi.mock('../../../utils/sentry.js', async (importOriginal) => ({
  ...(await importOriginal()),
  captureError: (...a) => mocks.captureError(...a),
}));
vi.mock('../MobileToday.jsx', () => ({ default: () => <p>TODAY</p> }));
vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: () => ({ data: [] }),
}));

const PANES = ['settings', 'train', 'progress', 'body'];

const PANE_FILES = [
  ['../MobileSettings.jsx', 'settings', 'SETTINGS PANE'],
  ['../MobileTrain.jsx', 'train', 'TRAIN PANE'],
  ['../MobileProgress.jsx', 'progress', 'PROGRESS PANE'],
  ['../MobileRecovery.jsx', 'body', 'BODY PANE'],
];

// vi.doMock after resetModules re-arms every pane's factory, so each render
// is a true first load and a factory call is a chunk request.
async function renderShell() {
  vi.resetModules();
  for (const [file, key, text] of PANE_FILES)
    vi.doMock(file, () => mocks.pane(key, text));
  const { default: MobileApp } = await import('../MobileApp.jsx');
  return render(<MobileApp />);
}
const tab = (name) => screen.getByRole('button', { name: new RegExp(name) });
const main = () => screen.getByRole('main');

beforeEach(() => {
  window.location.hash = '';
  for (const k of PANES) mocks[k].mockClear();
  mocks.captureError.mockClear();
  mocks.gate = null;
  mocks.fail = null;
});
afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
});

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('#857 AC 1: the cut is at the MobileApp.jsx import sites', () => {
  it('loads all four panes with top-level React.lazy and imports none statically', () => {
    const src = read('../MobileApp.jsx');
    const files = {
      MobileSettings: './MobileSettings.jsx',
      MobileTrain: './MobileTrain.jsx',
      MobileProgress: './MobileProgress.jsx',
      MobileRecovery: './MobileRecovery.jsx',
    };
    const lazies = Object.entries(files).filter(([name, file]) =>
      // Each factory tags a failed load (Scott's ruling 7313634750, item 1).
      new RegExp(
        `^const ${name} = lazy\\(\\(\\) =>\\s*import\\('${file.replaceAll('.', '\\.')}'\\)\\.catch\\(tagChunkLoad\\)\\s*\\);$`,
        'm'
      ).test(src)
    );
    expect(lazies.map(([n]) => n)).toEqual(Object.keys(files));
    // Every static specifier: `... from '…'` (single- or multi-line) and bare
    // side-effect imports. Lazy ones use import() and match neither.
    const noExt = (f) => f.replace(/\.jsx?$/, '');
    const statics = [...src.matchAll(/ from '([^']+)';$/gm)].map((m) => m[1]);
    const bare = [...src.matchAll(/^import '([^']+)';$/gm)].map((m) => m[1]);
    expect(statics.length).toBeGreaterThan(10);
    expect(bare).toEqual(['../../i18n/views.js']);
    const all = [...statics, ...bare].map(noExt);
    for (const file of [...Object.values(files), '../SettingsView.jsx'])
      expect(all, file).not.toContain(noExt(file));
  });
});

describe('#857 AC 2 and 4: opening on Today', () => {
  it('requests none of the four lazy panes', async () => {
    await renderShell();
    expect(await screen.findByText('TODAY')).toBeInTheDocument();
    for (const k of PANES) expect(mocks[k], k).not.toHaveBeenCalled();
  });
});

describe('#857 AC 4: the first open of each pane', () => {
  it.each([
    ['Train', 'TRAIN PANE', 'train'],
    ['Progress', 'PROGRESS PANE', 'progress'],
    ['Body', 'BODY PANE', 'body'],
  ])(
    'the first tap of %s fetches and renders that pane only',
    async (label, marker, key) => {
      const user = userEvent.setup();
      await renderShell();
      expect(mocks[key], 'before the tap').not.toHaveBeenCalled();
      await user.click(tab(label));
      expect(await within(main()).findByText(marker)).toBeInTheDocument();
      expect(mocks[key]).toHaveBeenCalledTimes(1);
      for (const k of PANES.filter((p) => p !== key))
        expect(mocks[k], k).not.toHaveBeenCalled();
    }
  );

  it('Settings from the top bar fetches and renders the Settings pane', async () => {
    const user = userEvent.setup();
    await renderShell();
    expect(mocks.settings, 'before the tap').not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(
      await within(main()).findByText('SETTINGS PANE')
    ).toBeInTheDocument();
    expect(mocks.settings).toHaveBeenCalledTimes(1);
    for (const k of PANES.filter((p) => p !== 'settings'))
      expect(mocks[k], k).not.toHaveBeenCalled();
  });

  it('while a chunk loads, the top bar and tab bar stay and only <main> waits', async () => {
    let release;
    mocks.gate = {
      key: 'progress',
      promise: new Promise((r) => {
        release = r;
      }),
    };
    const user = userEvent.setup();
    await renderShell();
    await user.click(tab('Progress'));
    // Pending: the chrome is there, the pane is not, and <main> shows nothing.
    expect(tab('Today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeVisible();
    expect(screen.queryByText('PROGRESS PANE')).toBeNull();
    // The old pane is gone at once: the route key unmounts it, as on main.
    expect(within(main()).queryByText('TODAY')).toBeNull();
    // Gate 2 decision 3: <main> is empty while it waits, so no fallback text
    // and no element that shows.
    expect(main().textContent.trim()).toBe('');
    for (const el of main().querySelectorAll('*')) expect(el).not.toBeVisible();
    release();
    expect(await within(main()).findByText('PROGRESS PANE')).toBeVisible();
    expect(tab('Today')).toBeInTheDocument();
  });
});

describe('#857 AC 6: a pane chunk that fails to load', () => {
  it('shows the message and Retry in <main>, keeps the tab bar, and reports once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fail = 'train';
    const user = userEvent.setup();
    await renderShell();
    await user.click(tab('Train'));
    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent(
      "This screen didn't load. Check your connection."
    );
    expect(tab('Today')).toBeInTheDocument();
    expect(mocks.captureError).toHaveBeenCalledTimes(1);
    const [error, context] = mocks.captureError.mock.calls[0];
    expect(error).toBeInstanceOf(Error);
    expect(context.pane).toBe('train');
    // jsdom cannot navigate, so a reload surfaces on its virtual console as
    // "not implemented"; that is the proof Retry reloads, not re-renders.
    const navigations = [];
    const onJsdomError = (e) => {
      if (e.type === 'not-implemented') navigations.push(e.message);
    };
    window.jsdom.virtualConsole.on('jsdomError', onJsdomError);
    try {
      await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    } finally {
      window.jsdom.virtualConsole.off('jsdomError', onJsdomError);
    }
    expect(navigations).toEqual([
      'Not implemented: navigation to another Document',
    ]);
    // Another tab still works: the error stays local to the failed pane.
    await user.click(tab('Today'));
    expect(within(main()).getByText('TODAY')).toBeInTheDocument();
    expect(within(main()).queryByRole('alert')).toBeNull();
  });

  it('clears when you open another lazy pane, which then loads', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.fail = 'train';
    const user = userEvent.setup();
    await renderShell();
    await user.click(tab('Train'));
    expect(await within(main()).findByRole('alert')).toBeInTheDocument();
    await user.click(tab('Progress'));
    expect(await within(main()).findByText('PROGRESS PANE')).toBeVisible();
    expect(within(main()).queryByRole('alert')).toBeNull();
    expect(mocks.progress).toHaveBeenCalledTimes(1);
  });
});

describe('#857 AC 7: copy', () => {
  // A catalogue entry is its comment and reference lines plus msgid/msgstr.
  const entries = (po) =>
    po
      .split(/\n\n+/)
      .map((block) => ({
        refs: [...block.matchAll(/^#: (.+)$/gm)].map((m) => m[1]),
        id: block.match(/^msgid "(.*)"$/m)?.[1],
        str: block.match(/^msgstr "(.*)"$/m)?.[1],
      }))
      .filter((e) => e.id);
  const SHELL = 'src/views/mobile/MobileApp.jsx';

  it('MobileApp.jsx adds one new message to the views catalogue, reuses Retry, and es has both', () => {
    const viewsEn = entries(read('../../../locales/views/en.po'));
    const viewsEs = entries(read('../../../locales/views/es.po'));
    const bootEn = entries(read('../../../locales/en.po'));
    const shell = viewsEn.filter((e) => e.refs.includes(SHELL));
    expect(shell.map((e) => e.id).sort()).toEqual([
      'Retry',
      "This screen didn't load. Check your connection.",
    ]);
    const shared = shell.filter((e) => e.refs.some((r) => r !== SHELL));
    expect(shared.map((e) => e.id)).toEqual(['Retry']);
    for (const { id } of shell) {
      const es = viewsEs.find((e) => e.id === id);
      expect(es?.str, id).toBeTruthy();
    }
    expect(bootEn.filter((e) => e.refs.includes(SHELL))).toEqual([]);
  });
});

describe('#857 ruling item 2: a route change remounts the pane', () => {
  it('Progress opens on its first sub-tab after Body (still loading) and back', async () => {
    let release;
    mocks.gate = { key: 'body', promise: new Promise((r) => (release = r)) };
    const user = userEvent.setup();
    vi.resetModules();
    for (const [file, key, text] of PANE_FILES)
      if (key !== 'progress') vi.doMock(file, () => mocks.pane(key, text));
    // A Progress stub with its own sub-tab state, as the real pane has.
    vi.doMock('../MobileProgress.jsx', async () => {
      mocks.progress();
      const { useState } = await import('react');
      function ProgressStub() {
        const [sub, setSub] = useState('load');
        return (
          <>
            <span data-testid="progress-pane">{sub}</span>
            <button type="button" onClick={() => setSub('history')}>
              History pane
            </button>
          </>
        );
      }
      return { default: ProgressStub };
    });
    const { default: MobileApp } = await import('../MobileApp.jsx');
    render(<MobileApp />);
    await user.click(tab('Progress'));
    const pane = await within(main()).findByTestId('progress-pane');
    expect(pane).toHaveTextContent('load');
    await user.click(screen.getByRole('button', { name: 'History pane' }));
    expect(pane).toHaveTextContent('history');
    await user.click(tab('Body')); // Body's chunk is held, still loading
    expect(mocks.body).toHaveBeenCalledTimes(1);
    await user.click(tab('Progress'));
    expect(
      await within(main()).findByTestId('progress-pane')
    ).toHaveTextContent('load');
    release();
  });
});

describe('#857 AC 5 and 6: a pane render error is not a failed chunk load', () => {
  it('goes up to the root boundary as on main, without the load message or a second report', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bug = new Error('a render bug in Train');
    const user = userEvent.setup();
    vi.resetModules();
    for (const [file, key, text] of PANE_FILES)
      if (key !== 'train') vi.doMock(file, () => mocks.pane(key, text));
    vi.doMock('../MobileTrain.jsx', () => {
      mocks.train();
      return {
        default: () => {
          throw bug;
        },
      };
    });
    const { default: MobileApp } = await import('../MobileApp.jsx');
    // Stands in for the root Sentry.ErrorBoundary, which reports on its own.
    const reachedRoot = vi.fn();
    class Root extends React.Component {
      state = { error: null };
      static getDerivedStateFromError(error) {
        return { error };
      }
      componentDidCatch(error) {
        reachedRoot(error);
      }
      render() {
        return this.state.error ? <p>ROOT FALLBACK</p> : this.props.children;
      }
    }
    render(
      <Root>
        <MobileApp />
      </Root>
    );
    await user.click(tab('Train'));
    expect(await screen.findByText('ROOT FALLBACK')).toBeVisible();
    expect(reachedRoot).toHaveBeenCalledWith(bug);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.captureError).not.toHaveBeenCalled();
  });
});
