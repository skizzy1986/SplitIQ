import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { act, render, screen, waitFor } from '@testing-library/react';
import ToolApp from '../ToolApp.jsx';
import { REP_TIMELINE } from '../timeline/rep.js';
import { createHashGrammar } from '../utils/hashGrammar.js';
import { summariseRep } from '../../squat/utils/repSummary.js';
import { SQUAT_MOVEMENT } from '../../movements/squat/movement.js';

// The shell root rendered for a movement that is not the squat (#758 5e, CR
// N2, #898). Every copy leaf is a sentinel, ⟦its key⟧, so a word the shell
// shows that does not come from the config it was handed is the squat's, and
// is caught. Capabilities, the worker and the scene are props: nothing is
// mocked.

const sentinel = (value, path = '') => {
  if (typeof value === 'string') return `⟦${path}⟧`;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value))
    return value.map((v, i) => sentinel(v, `${path}.${i}`));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      k === 'id' ? v : sentinel(v, path ? `${path}.${k}` : k),
    ])
  );
};

const leaves = (value, out = []) => {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => leaves(v, out));
  else if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (k !== 'id') leaves(v, out);
  }
  return out;
};

const OTHER = {
  ...SQUAT_MOVEMENT,
  id: 'lift',
  page: {
    title: 'Lift tool title',
    description: 'Lift tool description.',
    heading: 'Lift tool heading',
  },
  phases: SQUAT_MOVEMENT.phases.map((ph) => ({
    ...ph,
    name: `Lift phase ${ph.index + 1}`,
    heading: `Lift phase ${ph.index + 1} heading`,
    mode: `Lift mode ${ph.index + 1}.`,
  })),
  copy: sentinel(SQUAT_MOVEMENT.copy),
  // Two squat words outside the copy equal copy leaves (share.title 'Share'
  // is groupShare; the form-check label ends in repModelledShort), so these
  // get sentinels too, or the check below would flag the config, not the
  // shell.
  share: sentinel(SQUAT_MOVEMENT.share, 'share'),
  formCheck: { ...SQUAT_MOVEMENT.formCheck, label: '⟦formCheck.label⟧' },
};

// Every word the squat would show here: its copy, its page and its phases.
const SQUAT_WORDS = [
  ...leaves(SQUAT_MOVEMENT.copy),
  ...Object.values(SQUAT_MOVEMENT.page),
  ...SQUAT_MOVEMENT.phases.flatMap((ph) => [ph.name, ph.heading, ph.mode]),
];
const VISIBLE = [
  'aria-label',
  'aria-valuetext',
  'aria-description',
  'title',
  'placeholder',
  'alt',
];

// A one-word value must not be a whole text node or attribute; a longer one
// must not appear anywhere in the page's text, its attributes, the document
// title or the description.
function squatWordsShown() {
  const nodes = [];
  const walker = document.createTreeWalker(
    document.body,
    window.NodeFilter.SHOW_TEXT
  );
  while (walker.nextNode()) nodes.push(walker.currentNode.data.trim());
  const attrs = [...document.body.querySelectorAll('*')].flatMap((el) =>
    VISIBLE.map((a) => el.getAttribute(a)).filter((v) => v !== null)
  );
  const meta = document
    .querySelector('meta[name="description"]')
    ?.getAttribute('content');
  const whole = new Set([...nodes, ...attrs.map((a) => a.trim())]);
  const text = [document.body.textContent, ...attrs, document.title, meta];
  return SQUAT_WORDS.filter((w) => {
    const word = w.trim();
    if (!word) return false;
    return /\s/.test(word)
      ? text.some((t) => t?.includes(word))
      : whole.has(word);
  });
}

const grammar = createHashGrammar({
  path: '/lift',
  guidePanes: ['phases', 'metrics', 'measured', 'method', 'sources'],
  tabs: [],
  layers: { ...OTHER.layers, ids: OTHER.layers.available },
});

const ASSETS = join(process.cwd(), 'src/squat/assets');
const manifest = JSON.parse(
  readFileSync(join(ASSETS, 'squat-manifest.json'), 'utf8')
);
const raw = gunzipSync(readFileSync(join(ASSETS, 'squat-anatomy.bin')));
const buffer = raw.buffer.slice(
  raw.byteOffset,
  raw.byteOffset + raw.byteLength
);

function fakeScene() {
  const factory = vi.fn((opts) => {
    setTimeout(() => opts.onFirstFrame());
    return {
      setDepth() {},
      setLayers() {},
      setPalette() {},
      setReducedMotion() {},
      setActivation() {},
      setFocus() {},
      camera: {
        reset() {},
        preset() {},
        orbit() {},
        zoom() {},
        pose: () => null,
        setPose() {},
      },
      dispose() {},
    };
  });
  return vi.fn(() => Promise.resolve({ createAnatomyScene: factory }));
}

const workers = [];
const createWorker = () => {
  const w = { postMessage: vi.fn(), terminate: vi.fn() };
  workers.push(w);
  return w;
};

const renderTool = (movement = OTHER, props = {}) =>
  render(
    <ToolApp
      movement={movement}
      manifestUrl="/lift-manifest.json"
      capabilities={{ webgl: true, decompression: true, worker: true }}
      createWorker={createWorker}
      summarise={summariseRep}
      timeline={REP_TIMELINE}
      grammar={grammar}
      {...props}
    />
  );

// jsdom writes 0 as 0px; read the expected value back through a style.
const columns = (n) => {
  const probe = document.createElement('div');
  probe.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
  return probe.style.gridTemplateColumns;
};

const WIDE = '(min-width: 761px)';
const wideScreen = () => {
  window.matchMedia = (q) => ({
    matches: q === WIDE,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  });
};

beforeEach(() => {
  workers.length = 0;
  globalThis.fetch = vi
    .fn()
    .mockResolvedValue({ ok: true, json: () => Promise.resolve(manifest) });
  window.history.replaceState(null, '', '/lift');
  document.title = 'SplitIQ';
});
afterEach(() => {
  window.localStorage.clear();
  delete window.matchMedia;
});

describe('ToolApp with a movement that is not the squat', () => {
  it('shows only its own words at the first paint', () => {
    globalThis.fetch = vi.fn(() => new Promise(() => {}));
    renderTool();
    expect(
      screen.getByRole('heading', { level: 1, name: OTHER.page.heading })
    ).toBeInTheDocument();
    expect(document.title).toBe(OTHER.page.title);
    expect(
      document.querySelector('meta[name="description"]').getAttribute('content')
    ).toBe(OTHER.page.description);
    expect(screen.getByTestId('lift-hero')).toBeInTheDocument();
    expect(screen.queryByTestId('squat-hero')).toBeNull();
    expect(screen.getByTestId('muscle-list-placeholder').textContent).toBe(
      '⟦musclesLoading⟧'
    );
    expect(
      screen.getByRole('heading', { level: 2, name: '⟦phasesTitle⟧' })
    ).toBeInTheDocument();
    expect(squatWordsShown()).toEqual([]);
  });

  it('lays the phase strip out in as many columns as it has phases', () => {
    wideScreen();
    globalThis.fetch = vi.fn(() => new Promise(() => {}));
    const four = { ...OTHER, phases: OTHER.phases.slice(0, 4) };
    renderTool(four);
    const strip = screen
      .getByRole('heading', { level: 2, name: '⟦phasesTitle⟧' })
      .closest('section')
      .querySelector('ol');
    expect(strip.style.gridTemplateColumns).toBe(columns(4));
    expect([...strip.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(
      ['Lift phase 1', 'Lift phase 2', 'Lift phase 3', 'Lift phase 4']
    );
  });

  it('shows only its own words once the model is drawn and a muscle is picked', async () => {
    wideScreen();
    window.history.replaceState(null, '', '/lift#m=soleus');
    renderTool(OTHER, { loadScene: fakeScene() });
    await waitFor(() => expect(workers).toHaveLength(1));
    act(() => {
      workers[0].onmessage({ data: { type: 'done', buffer } });
    });
    await waitFor(() =>
      expect(screen.getByTestId('load-status')).toHaveTextContent('⟦loadReady⟧')
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '⟦muscleClear⟧' })
      ).toBeInTheDocument()
    );
    expect(screen.getByRole('slider', { name: '⟦repTime⟧' })).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('⟦repSeconds⟧')
    );
    expect(
      screen
        .getByRole('heading', { level: 2, name: '⟦phasesTitle⟧' })
        .closest('section')
        .querySelector('ol').style.gridTemplateColumns
    ).toBe(columns(OTHER.phases.length));
    expect(squatWordsShown()).toEqual([]);
  });

  it('shows only its own words when the manifest fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    renderTool();
    await waitFor(() =>
      expect(screen.getByTestId('muscle-list-placeholder').textContent).toBe(
        '⟦musclesFailed⟧'
      )
    );
    expect(squatWordsShown()).toEqual([]);
  });
});

// The control: handed the squat, the same check finds the squat's words, so
// the empty results above are not a check that cannot fire.
describe('the squat-word check', () => {
  it('finds the squat words when the movement is the squat', () => {
    globalThis.fetch = vi.fn(() => new Promise(() => {}));
    renderTool(SQUAT_MOVEMENT);
    expect(squatWordsShown()).toEqual(
      expect.arrayContaining([
        SQUAT_MOVEMENT.page.title,
        SQUAT_MOVEMENT.page.heading,
        SQUAT_MOVEMENT.copy.musclesLoading,
        SQUAT_MOVEMENT.copy.phasesTitle,
      ])
    );
  });
});
