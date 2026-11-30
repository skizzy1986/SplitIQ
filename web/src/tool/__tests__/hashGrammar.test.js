import {
  CAM_LIMITS,
  createHashGrammar,
  MUSCLE_SLUG_RE,
  T_MAX,
} from '../utils/hashGrammar.js';
import * as squat from '../../squat/utils/squatHash.js';
import { SQUAT_LAYERS } from '../../squat/constants/layers.js';

// The grammar the shell hands every movement (#758 D4). The squat's instance
// is pinned by squatHash.test.js and shareLinks.golden.test.jsx, unedited.
// No movement uses an extra key or `show` until the row page (#760), so those
// branches are tested here on a made-up row-like grammar; what has not run
// against a real row config is carried over to #760.
const SPM = {
  key: 'spm',
  parse: (s) => {
    const n = /^\d{2}$/.test(s) ? Number(s) : NaN;
    return n >= 16 && n <= 40 && n % 2 === 0 ? n : null;
  },
};
const ROWISH = createHashGrammar({
  path: '/rowish',
  guidePanes: ['phases', 'sources'],
  tabs: ['angles', 'force'],
  layers: {
    ids: ['muscles', 'skeleton', 'skin'],
    hashKey: 'show',
    defaults: { muscles: false, skeleton: false, skin: true },
  },
  extras: [SPM],
});

describe('createHashGrammar: the squat instance', () => {
  it('re-exports every name squatHash.js had, from one grammar', () => {
    expect(Object.keys(squat).sort()).toEqual(
      [
        'CAM_LIMITS',
        'GRAPH_TAB_IDS',
        'GUIDE_PANE_IDS',
        'LAYER_IDS',
        'MUSCLE_SLUG_RE',
        'T_MAX',
        'camToPose',
        'formatSquatHash',
        'parseSquatHash',
        'poseToCam',
        'shareState',
        'shareUrl',
      ].sort()
    );
    expect(squat.LAYER_IDS).toEqual(SQUAT_LAYERS.available);
    expect(squat.T_MAX).toBe(T_MAX);
    expect(squat.MUSCLE_SLUG_RE).toBe(MUSCLE_SLUG_RE);
    expect(squat.CAM_LIMITS).toBe(CAM_LIMITS);
    // The values, not only the names (M41, M41b).
    expect(squat.GUIDE_PANE_IDS).toEqual([
      'phases',
      'metrics',
      'measured',
      'method',
      'sources',
    ]);
    expect(squat.GRAPH_TAB_IDS).toEqual([
      'angles',
      'moments',
      'force',
      'act',
      'len',
    ]);
  });

  it('drops a row-only key on /squat, and re-formats without it', () => {
    const state = squat.parseSquatHash('#t=1.00&spm=24&paused&show=skin');
    expect(state).not.toHaveProperty('spm');
    expect(state).not.toHaveProperty('show');
    expect(squat.formatSquatHash(state)).toBe('#t=1.00&paused');
    expect(squat.formatSquatHash({ ...state, spm: 24, show: ['skin'] })).toBe(
      '#t=1.00&paused'
    );
  });

  it('shares to /squat', () => {
    expect(squat.shareUrl('https://x.test', { t: 1, paused: true })).toBe(
      'https://x.test/squat#t=1.00&paused'
    );
  });
});

describe('createHashGrammar: what an instance returns', () => {
  it('returns its four functions only (D4 as amended at #884)', () => {
    expect(Object.keys(ROWISH).sort()).toEqual(
      ['format', 'parse', 'shareState', 'shareUrl'].sort()
    );
    for (const fn of Object.values(ROWISH)) expect(typeof fn).toBe('function');
  });
});

describe('createHashGrammar: extras and show (made-up row-like grammar)', () => {
  const EMPTY = {
    guide: null,
    t: null,
    spm: null,
    tab: null,
    m: null,
    paused: false,
    cam: null,
    show: null,
    heat: false,
  };

  it('names the layer list after its key, with extras in the empty state', () => {
    expect(ROWISH.parse('')).toEqual(EMPTY);
    expect(Object.keys(ROWISH.parse(''))).toEqual(Object.keys(EMPTY));
  });

  it('writes extras after t and before tab, then show before heat', () => {
    expect(
      ROWISH.format({
        heat: true,
        show: ['skeleton'],
        tab: 'force',
        spm: 24,
        t: 2,
        guide: 'phases',
        m: 'soleus',
        paused: true,
      })
    ).toBe(
      '#guide=phases&t=2.00&spm=24&tab=force&m=soleus&paused&show=skeleton&heat'
    );
  });

  it('reads an extra through its parse, dropping an invalid value', () => {
    expect(ROWISH.parse('#spm=24').spm).toBe(24);
    expect(ROWISH.parse('#spm=25').spm).toBeNull();
    expect(ROWISH.parse('#spm=abc&spm=999').spm).toBeNull();
    expect(ROWISH.parse('#spm=20&spm=nope').spm).toBe(20);
    expect(ROWISH.format({ spm: 25 })).toBe('');
    expect(ROWISH.format({ spm: '24' })).toBe('#spm=24');
  });

  it('writes show only when it differs from the defaults', () => {
    expect(ROWISH.format({ show: ['skin'] })).toBe('');
    expect(ROWISH.format({ show: ['skin', 'muscles'] })).toBe(
      '#show=muscles,skin'
    );
    expect(ROWISH.format({ show: [] })).toBe('#show=');
    expect(ROWISH.parse('#show=skin').show).toBeNull();
    expect(ROWISH.parse('#show=skin,muscles,nope').show).toEqual([
      'muscles',
      'skin',
    ]);
    expect(ROWISH.parse('#show=').show).toEqual([]);
    expect(ROWISH.parse('#hide=skin').show).toBeNull();
  });

  it('round-trips through parse', () => {
    for (const hash of [
      '#t=1.20&spm=30&show=muscles,skeleton,skin',
      '#guide=sources&spm=16&tab=angles&paused&cam=10,80,3.00&show=&heat',
    ]) {
      expect(ROWISH.format(ROWISH.parse(hash))).toBe(hash);
    }
  });

  it('shares the live layers and extras, to its own path', () => {
    const state = ROWISH.shareState({
      frame: 3,
      t: 1.5,
      layers: { muscles: true, skeleton: false, skin: true },
      heatmap: false,
      spm: 28,
    });
    expect(state).toEqual({
      ...EMPTY,
      t: 1.5,
      spm: 28,
      paused: true,
      show: ['muscles', 'skin'],
    });
    expect(ROWISH.shareUrl('https://x.test', state)).toBe(
      'https://x.test/rowish#t=1.50&spm=28&paused&show=muscles,skin'
    );
    const untouched = ROWISH.shareState({
      frame: 0,
      t: 0,
      layers: { muscles: false, skeleton: false, skin: true },
      heatmap: false,
      spm: 99,
    });
    expect(untouched).toEqual(EMPTY);
    expect(ROWISH.shareState({ frame: 0, t: 0 }).show).toBeNull();
  });
});

// Today's behaviour, pinned so #760 meets no surprise (#758 5c, ruled
// test-only). Whether a key collision should throw is #760's to decide.
describe('createHashGrammar: behaviour pinned for #760 (made-up grammars)', () => {
  it('hands an extra its value as a string, whatever it was given (M10)', () => {
    const N = createHashGrammar({
      path: '/n',
      guidePanes: [],
      tabs: [],
      layers: { ids: ['skin'], hashKey: 'show', defaults: { skin: true } },
      extras: [{ key: 'n', parse: (s) => (s.trim() === '24' ? 24 : null) }],
    });
    expect(N.format({ n: 24 })).toBe('#n=24');
    expect(N.shareState({ frame: 0, t: 0, n: 24 }).n).toBe(24);
  });

  it('compares show with its defaults after cleaning the list (M42)', () => {
    expect(ROWISH.format({ show: ['skin', 'nope'] })).toBe('');
    expect(ROWISH.format({ show: ['nope', 'skin', 'skin'] })).toBe('');
  });

  it('reads an extra by its exact key only (M43)', () => {
    expect(ROWISH.parse('#spmx=24&SPM=24&sp=24')).toEqual(ROWISH.parse(''));
  });

  it('lets a core key win over an extra with the same key (M44)', () => {
    const tag = (key) => ({
      key,
      parse: (s) => (/^[a-z]+$/.test(s) ? `${key}:${s}` : null),
    });
    const C = createHashGrammar({
      path: '/c',
      guidePanes: ['phases'],
      tabs: ['angles', 'force'],
      layers: {
        ids: ['muscles', 'skin'],
        hashKey: 'hide',
        defaults: { muscles: true, skin: true },
      },
      extras: [
        tag('tab'),
        tag('hide'),
        { key: 'n', parse: (s) => `first:${s}` },
        { key: 'n', parse: (s) => `second:${s}` },
      ],
    });
    // A valid core value goes to the core key; what the core drops goes to
    // the extra, except under the hashKey, which never falls through.
    expect(C.parse('#tab=force').tab).toBe('force');
    expect(C.parse('#tab=zzz').tab).toBe('tab:zzz');
    expect(C.parse('#hide=skin').hide).toEqual(['skin']);
    expect(C.parse('#hide=zzz').hide).toBeNull();
    // Two extras with one key: the first parses, both write.
    expect(C.parse('#n=a').n).toBe('first:a');
    expect(C.format({ tab: 'force', hide: ['skin'], n: 'a' })).toBe(
      '#tab=tab:force&hide=hide:skin&n=first:a&n=second:a&tab=force&hide=skin'
    );
    expect(C.shareState({ frame: 0, t: 0, tab: 'force', n: 'a' })).toEqual({
      guide: null,
      t: null,
      tab: 'force',
      hide: null,
      n: 'second:a',
      m: null,
      paused: false,
      cam: null,
      heat: false,
    });
  });
});
