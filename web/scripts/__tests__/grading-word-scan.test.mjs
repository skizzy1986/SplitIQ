// @vitest-environment node
//
// #819 S5 (Gate 2 decision 6): the heart-rate zone words describe how a zone
// feels and never grade a number or the person. This collects every string in
// the copy file and in the files that render it, in both languages, and fails
// on a grading word. The last test plants one to prove the scan catches it.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HR_ZONE_COPY } from '../../src/constants/hrZoneCopy.js';

const require = createRequire(import.meta.url);
const espree = require('espree');

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, '../../src');

const FILES = [
  'constants/hrZoneCopy.js',
  'components/HrZoneTable.jsx',
  'components/MaxHrCard.jsx',
  'components/RestingHrCard.jsx',
  'components/BpmForm.jsx',
  'views/HeartRateSettings.jsx',
];

const GRADING = [
  /\bgood\b/i,
  /\bbad\b/i,
  /\bgreat\b/i,
  /\bpoor\b/i,
  /\bexcellent\b/i,
  /\bwell done\b/i,
  /\b(ab)?normal\b/i,
  /\b(un)?healthy\b/i,
  /\bdanger/i,
  /\btoo (high|low|fast|slow)\b/i,
  /\bhigh\b/i,
  /\brisky\b/i,
  /\boptimal\b/i,
  /\b(slow down|speed up|push harder)\b/i,
  /\bbuen[oa]s?\b/i,
  /\bmal[oa]s?\b/i,
  /\bexcelente\b/i,
  /\bsaludable\b/i,
  /\bpeligr/i,
  /\bdemasiado\b/i,
  /\b(más despacio|baja el ritmo)\b/i,
  /\bmuy alta\b/i,
  /\bmejor\b/i,
  /\briesgo\b/i,
];

const grades = (s) => GRADING.filter((re) => re.test(s)).map(String);

function texts(source) {
  const ast = espree.parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  });
  const found = [];
  const walk = (node) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'Literal' && typeof node.value === 'string') {
      found.push(node.value);
    } else if (node.type === 'TemplateElement') {
      found.push(node.value.cooked ?? node.value.raw);
    } else if (node.type === 'JSXText') {
      found.push(node.value);
    }
    for (const key of Object.keys(node)) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(walk);
      else if (child && typeof child === 'object') walk(child);
    }
  };
  walk(ast);
  return found;
}

// Every word the copy can produce, with the functions called on a number.
function rendered(copy) {
  const out = [];
  const visit = (v) => {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'function') out.push(String(v(142)));
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(copy);
  return out;
}

describe('heart-rate words never grade (#819 S5)', () => {
  it.each(['en', 'es'])('the %s copy has no grading word', (lang) => {
    const hits = rendered(HR_ZONE_COPY[lang]).filter((s) => grades(s).length);
    expect(hits).toEqual([]);
  });

  it.each(FILES)('%s has no grading word in any string', (rel) => {
    const source = readFileSync(resolve(srcDir, rel), 'utf8');
    const hits = texts(source).filter((s) => grades(s).length);
    expect(hits).toEqual([]);
  });

  it('catches a planted grading word in each language', () => {
    const planted = `export const X = {
      en: 'That is a good resting rate.',
      es: 'Tu frecuencia es buena.',
      t: \`too high\`,
      high: 'A high reading.',
      risky: 'That is risky.',
      optimal: 'The optimal zone.',
      alta: 'Una zona muy alta.',
      mejor: 'El mejor valor.',
      riesgo: 'Hay riesgo.',
    };`;
    const hits = texts(planted).filter((s) => grades(s).length);
    expect(hits).toEqual([
      'That is a good resting rate.',
      'Tu frecuencia es buena.',
      'too high',
      'A high reading.',
      'That is risky.',
      'The optimal zone.',
      'Una zona muy alta.',
      'El mejor valor.',
      'Hay riesgo.',
    ]);
  });

  // Mutation checks: if a pattern is dropped from GRADING, this fails even
  // if the planted paragraph above is also edited.
  it.each(['high', 'risky', 'optimal', 'muy alta', 'mejor', 'riesgo'])(
    'the list itself matches the planted word %s',
    (word) => {
      expect(grades(word).length).toBeGreaterThan(0);
    }
  );
});
