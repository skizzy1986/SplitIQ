import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The prose scan over every movement config (R16, #444): the honesty rules of
// VISION.md ("modelled vs measured") as rules, not as one movement's fixture.
// Each rule lists what a config and its manifest get wrong. The real configs
// must list nothing; a synthetic config breaking one rule must list that
// rule's problem. The squat's fixture-shaped checks (its counts, its exact
// pinned strings, the numbers it matches against its references doc, the
// model values its prose fills) stay in squat/__tests__/content.test.js,
// unweakened.

const ROOT = process.cwd();
const MOVEMENTS = join(ROOT, 'src/movements');

// Every string reachable in a value, with its path.
function strings(value, path, out = []) {
  if (typeof value === 'string') out.push([path, value]);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  }
  return out;
}

const EMG_ACTIVATION = /EMG\s+activation|activation\s*\(?EMG/i;
const MEASURED_ACTIVATION = /measured activation/i;
const YEAR = /\b(19|20)\d\d\b/;

// Two rules have no subject in any config yet: the squat's share copy reaches
// its config in 5c and its activation copy (note, basis, none, legend) in 5d.
// Until then content.test.js holds their real checks. A rule whose subject is
// missing fails, unless it is still listed here; the configs-on-disk test
// below fails once a listed subject arrives, so the PR adding it must take the
// rule off this list. TODO(#758 5c, 5d): empty this list.
export const PENDING = new Map([
  ['shareClaimsNothingMeasured', '5c'],
  ['activationCopyHasNoYear', '5d'],
]);
const ACTIVATION_COPY = ['note', 'basis', 'none', 'legend'];
export const SUBJECTS = {
  shareClaimsNothingMeasured: (c) => Object.hasOwn(c, 'share'),
  activationCopyHasNoYear: (c) =>
    ACTIVATION_COPY.every((k) => Object.hasOwn(c.activation ?? {}, k)),
};
const noSubject = (rule, c, ctx) =>
  SUBJECTS[rule](c) || ctx?.pending?.has(rule)
    ? null
    : [`${rule} has no subject in this config`];

// `ctx` is { manifest, docExists, pending? }.
export const RULES = {
  // The muscle card renders each role sentence beside "not EMG".
  rolesNeverCiteEmg(c, { manifest }) {
    return manifest.meta.muscles
      .filter((m) => !m.role || /\bEMG\b/i.test(m.role))
      .map((m) => `role of ${m.name} is empty or cites EMG`);
  },

  activationNeverMeasured(c, { manifest }) {
    const prose = [
      ...strings(c, 'config'),
      ...manifest.meta.muscles.map((m, i) => [`role ${i}`, m.role ?? '']),
    ];
    return prose
      .filter(([, s]) => EMG_ACTIVATION.test(s) || MEASURED_ACTIVATION.test(s))
      .map(([p]) => `claims measured or EMG activation: ${p}`);
  },

  // The bands are the model's own steps: no copy implies a dated citation.
  activationCopyHasNoYear(c, ctx) {
    const missing = noSubject('activationCopyHasNoYear', c, ctx);
    if (missing) return missing;
    return strings(c.activation, 'activation')
      .filter(([, s]) => YEAR.test(s))
      .map(([p]) => `a year in the activation copy: ${p}`);
  },

  regionsComplete(c, { manifest }) {
    const { regionNames, regionOf } = c.muscles;
    const n = manifest.meta.muscles.length;
    const out = [];
    if (regionNames.some((r) => /^other$/i.test(r.trim()))) {
      out.push('a region is called Other');
    }
    if (new Set(regionNames).size !== regionNames.length) {
      out.push('two regions share a name');
    }
    if (regionOf.length !== n) {
      out.push(`regionOf has ${regionOf.length} entries for ${n} muscles`);
    }
    const bad = regionOf.filter(
      (r) => !Number.isInteger(r) || r < 0 || r >= regionNames.length
    );
    if (bad.length) out.push('a muscle has no region');
    const used = new Set(regionOf);
    regionNames.forEach((name, i) => {
      if (!used.has(i)) out.push(`region ${name} has no muscle`);
    });
    return out;
  },

  // A share link opens the modelled tool: its copy claims nothing measured.
  shareClaimsNothingMeasured(c, ctx) {
    const missing = noSubject('shareClaimsNothingMeasured', c, ctx);
    if (missing) return missing;
    return strings(c.share, 'share')
      .filter(([, s]) => /measur|record/i.test(s))
      .map(([p]) => `share copy claims a measurement: ${p}`);
  },

  referencesDocExists(c, { docExists }) {
    return typeof c.referencesDoc === 'string' &&
      /\.md$/.test(c.referencesDoc) &&
      docExists(c.referencesDoc)
      ? []
      : [`no references doc at ${c.referencesDoc}`];
  },
};

const ids = readdirSync(MOVEMENTS, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name !== '__tests__')
  .map((e) => e.name)
  .filter((id) => existsSync(join(MOVEMENTS, id, 'movement.js')));

const docExists = (path) => {
  const file = join(ROOT, '..', path);
  return existsSync(file) && readFileSync(file, 'utf8').trim().length > 0;
};

const configs = await Promise.all(
  ids.map(async (id) => {
    const [config] = Object.values(await import(`../${id}/movement.js`));
    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'src', id, 'assets', config.data.manifest.file),
        'utf8'
      )
    );
    return [id, config, { manifest, docExists, pending: PENDING }];
  })
);

describe('the prose of every movement config', () => {
  it('includes the squat', () => {
    expect(ids).toContain('squat');
  });

  describe.each(configs)('%s', (_id, config, ctx) => {
    it('has muscles to scan', () => {
      expect(ctx.manifest.meta.muscles.length).toBeGreaterThan(0);
    });

    it.each(Object.keys(RULES))('passes %s', (rule) => {
      expect(RULES[rule](config, ctx)).toEqual([]);
    });

    it.each([...PENDING])(
      'still lacks the subject of %s (due in %s; take it off PENDING when it lands)',
      (rule) => {
        expect(SUBJECTS[rule](config)).toBe(false);
      }
    );
  });
});

// A made-up movement whose prose passes every rule, then one break per rule.
const SAMPLE = {
  muscles: { regionNames: ['Hips', 'Knees'], regionOf: [0, 1, 1] },
  activation: {
    bands: [{ id: 'low', name: 'Low', max: 1 }],
    note: 'Indicative estimate, not EMG.',
    basis: 'From the model, not a lab.',
    none: 'No muscle is working hard here.',
    legend: 'Low to high, modelled.',
  },
  share: { button: 'Copy link', copied: 'Link copied.' },
  method: { modelled: ['Activation is estimated, not measured.'] },
  referencesDoc: 'docs/x/REFERENCES.md',
};
const MANIFEST = {
  meta: {
    muscles: [
      { name: 'Gluteus maximus', role: 'Extends the hip.' },
      { name: 'Vastus lateralis', role: 'Extends the knee.' },
      { name: 'Soleus', role: 'Flexes the ankle.' },
    ],
  },
};
const CTX = {
  manifest: MANIFEST,
  docExists: (p) => p === SAMPLE.referencesDoc,
};
const withRole = (i, role) => ({
  ...CTX,
  manifest: {
    meta: {
      muscles: MANIFEST.meta.muscles.map((m, k) =>
        k === i ? { ...m, role } : m
      ),
    },
  },
});

const without = (o, k) => {
  const c = { ...o };
  delete c[k];
  return c;
};

// [rule, config, ctx, the problem it must report]
const BROKEN = [
  [
    'rolesNeverCiteEmg',
    SAMPLE,
    withRole(1, 'High EMG through the drive.'),
    'role of Vastus lateralis is empty or cites EMG',
  ],
  [
    'rolesNeverCiteEmg',
    SAMPLE,
    withRole(2, ''),
    'role of Soleus is empty or cites EMG',
  ],
  [
    'activationNeverMeasured',
    { ...SAMPLE, method: { modelled: ['This is measured activation.'] } },
    CTX,
    'claims measured or EMG activation: config.method.modelled.0',
  ],
  [
    'activationNeverMeasured',
    { ...SAMPLE, guide: { body: [{ b: 'activation (EMG)' }] } },
    CTX,
    'claims measured or EMG activation: config.guide.body.0.b',
  ],
  [
    'activationCopyHasNoYear',
    {
      ...SAMPLE,
      activation: { ...SAMPLE.activation, note: 'After Smith 2014.' },
    },
    CTX,
    'a year in the activation copy: activation.note',
  ],
  [
    'regionsComplete',
    {
      ...SAMPLE,
      muscles: { regionNames: ['Hips', 'Other'], regionOf: [0, 1, 1] },
    },
    CTX,
    'a region is called Other',
  ],
  [
    'regionsComplete',
    {
      ...SAMPLE,
      muscles: { regionNames: ['Hips', 'Knees'], regionOf: [0, 1] },
    },
    CTX,
    'regionOf has 2 entries for 3 muscles',
  ],
  [
    'regionsComplete',
    {
      ...SAMPLE,
      muscles: { regionNames: ['Hips', 'Knees'], regionOf: [0, 1, 2] },
    },
    CTX,
    'a muscle has no region',
  ],
  [
    'regionsComplete',
    {
      ...SAMPLE,
      muscles: { regionNames: ['Hips', 'Knees', 'Feet'], regionOf: [0, 1, 1] },
    },
    CTX,
    'region Feet has no muscle',
  ],
  [
    'regionsComplete',
    {
      ...SAMPLE,
      muscles: { regionNames: ['Hips', 'Hips'], regionOf: [0, 1, 1] },
    },
    CTX,
    'two regions share a name',
  ],
  [
    'shareClaimsNothingMeasured',
    {
      ...SAMPLE,
      share: { ...SAMPLE.share, copied: 'Your recorded rep is linked.' },
    },
    CTX,
    'share copy claims a measurement: share.copied',
  ],
  [
    'activationCopyHasNoYear',
    {
      ...SAMPLE,
      activation: { bands: SAMPLE.activation.bands, note: 'Estimate.' },
    },
    CTX,
    'activationCopyHasNoYear has no subject in this config',
  ],
  [
    'shareClaimsNothingMeasured',
    without(SAMPLE, 'share'),
    CTX,
    'shareClaimsNothingMeasured has no subject in this config',
  ],
  [
    'referencesDocExists',
    { ...SAMPLE, referencesDoc: 'docs/x/MISSING.md' },
    CTX,
    'no references doc at docs/x/MISSING.md',
  ],
];

describe('a synthetic movement', () => {
  it.each(Object.keys(RULES))('passes %s when honest', (rule) => {
    expect(RULES[rule](SAMPLE, CTX)).toEqual([]);
  });

  it.each(BROKEN)('fails %s: %#', (rule, config, ctx, problem) => {
    expect(RULES[rule](config, ctx)).toContain(problem);
    // No other rule fires, so each failure is the rule's own.
    for (const other of Object.keys(RULES).filter((r) => r !== rule)) {
      expect(RULES[other](config, ctx), other).toEqual([]);
    }
  });

  it('covers every rule with at least one break', () => {
    expect(new Set(BROKEN.map(([rule]) => rule))).toEqual(
      new Set(Object.keys(RULES))
    );
  });
});
