// The grading-word scan shared by the heart-rate copy (#819 S5) and the RPE
// copy (#819 S6). Words that grade a number or the person, as stems. JS \b is
// ASCII-only, so each stem is wrapped in a Unicode letter/number lookbehind and
// lookahead with the `iu` flags, which also matches an accented start such as
// "óptimo". Used by tests only.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const espree = require('espree');

// Stem sources, compiled below. There is no allow-list: a hit anywhere in the
// copy or files a scan names fails it.
export const GRADING_STEMS = [
  'high(er|est)?',
  'risk(s|y|ier|iest)?',
  'optim(al|um|ally|ised?|ized?)',
  'sub-?optimal',
  'better|worse|best|worst',
  '(too )?low(er|est)?',
  'elevated',
  'muy alt[oa]s?',
  'alt[oa]s?',
  'baj[oa]s?',
  'mejor(ar|es|as?)?',
  'peor(es)?',
  'riesg(o|os|oso|osa|osos|osas)',
  'arriesgad[oa]s?',
  '[óo]ptim[oa]s?',
  'ideal(es)?',
  'elevad[oa]s?',
  'excelentes?',
  'saludables?',
  '(buen|mal)[oa]s?|buenísim[oa]s?|malísim[oa]s?',
  'good',
  'bad',
  'great',
  'poor',
  'excellent',
  'well done',
  '(ab)?normal',
  '(un)?healthy',
  'danger\\p{L}*',
  'too (fast|slow)',
  'slow down|speed up|push harder',
  'peligr\\p{L}*',
  'demasiado',
  'más despacio',
];

export const GRADING = GRADING_STEMS.map(
  (s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'iu')
);

export const grades = (s) => GRADING.filter((re) => re.test(s)).map(String);

export function texts(source) {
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
export function rendered(copy) {
  const out = [];
  const visit = (v) => {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'function') out.push(String(v(142)));
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(copy);
  return out;
}
