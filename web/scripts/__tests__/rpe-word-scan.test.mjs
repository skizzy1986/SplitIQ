// @vitest-environment node
//
// #819 S6 (spec criterion 10): the session-effort words describe and ask, and
// never say a rating is good, bad, too hard or too easy. This scans every
// string in the new RPE copy, both languages; every string in the files that
// render it; the anchor words shown at the point of rating, in English and as
// the Spanish catalogue translates them; and fails on any grading stem from
// scripts/gradingWords.mjs, with RPE-specific additions below.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RPE_COPY } from '../../src/constants/rpeCopy.js';
import { GRADING_STEMS, rendered, texts } from '../gradingWords.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(here, '../../src');
const read = (rel) => readFileSync(resolve(srcDir, rel), 'utf8');

// Words that grade an effort rather than a number. Kept here, not in the
// shared list, so the heart-rate scan's stems are unchanged by this slice.
const RPE_STEMS = [
  'too (hard|easy|much|little)',
  'not enough',
  'perfect\\p{L}*',
  'nice(r|st|ly)?',
  'well',
  'wrong',
  'lazy',
  'weak(er|est|ly)?',
  'awesome',
  'amazing',
  'fantastic',
  'great\\p{L}*',
  'demasiad[oa]s?',
  'perfect[oa]s?',
  'bien',
  'buen[oa]?s?',
  'mal(a|o|as|os)?',
  'flojos?|flojas?',
  'insuficientes?',
  'suficientes?',
  'genial(es)?',
  'increíbles?',
  'fenomenal(es)?',
  'débil(es)?',
  // Instructions and verdicts on what to do next, not descriptions.
  'should(n.t)?',
  'harder',
  'easier',
  'try (harder|more)',
  'debes',
  'debería(s|n)?',
  'más fuerte',
  'esfuérzate',
];
const GRADING = [...GRADING_STEMS, ...RPE_STEMS].map(
  (s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'iu')
);
const grades = (s) => GRADING.filter((re) => re.test(s)).map(String);

// Files written for S6, scanned whole.
const FILES = [
  'constants/rpeCopy.js',
  'components/RpeScale.jsx',
  'components/SessionRpePrompt.jsx',
  'components/LogEntry.jsx',
  'views/LogView.jsx',
  'constants/srpeGuideMessages.js',
];

// LogSessionForm's own effort words (the anchor line under the scale). The
// rest of that file is the strength form, whose example name "Lower 2" names a
// session, not a grade; it is outside S6's words.
function logFormEffortWords() {
  const src = read('components/LogSessionForm.jsx');
  const block = src.slice(
    src.indexOf('const srpeAnchor'),
    src.indexOf('const srpeColor')
  );
  return [...block.matchAll(/t`([^`]*)`/g)].map((m) => m[1]);
}

// A small .po reader: msgid -> msgstr, with multi-line strings joined.
function readPo(rel) {
  const map = new Map();
  let key = null;
  let id = '';
  let str = '';
  const flush = () => {
    if (id) map.set(id, str);
    id = '';
    str = '';
  };
  for (const line of read(rel).split('\n')) {
    const m = line.match(/^(msgid|msgstr) "(.*)"$/);
    const more = line.match(/^"(.*)"$/);
    if (m) {
      if (m[1] === 'msgid') flush();
      key = m[1];
      if (key === 'msgid') id = JSON.parse(`"${m[2]}"`);
      else str = JSON.parse(`"${m[2]}"`);
    } else if (more && key) {
      const s = JSON.parse(`"${more[1]}"`);
      if (key === 'msgid') id += s;
      else str += s;
    }
  }
  flush();
  return map;
}

function anchorMessages() {
  const src = read('constants/srpeGuideMessages.js');
  return [
    ...src.matchAll(/anchor: msg\(\{\s*message:\s*'((?:[^'\\]|\\.)*)'/g),
  ].map((m) => m[1].replace(/\\'/g, "'"));
}

describe('RPE words never grade (#819 S6)', () => {
  it.each(['en', 'es'])('the %s copy has no grading word', (lang) => {
    const strings = rendered(RPE_COPY[lang]);
    expect(strings.length).toBeGreaterThan(10);
    expect(strings.filter((s) => grades(s).length)).toEqual([]);
  });

  it.each(FILES)('%s has no grading word in any string', (rel) => {
    const hits = texts(read(rel)).filter((s) => grades(s).length);
    expect(hits).toEqual([]);
  });

  it("the manual form's effort words have none", () => {
    const words = logFormEffortWords();
    expect(words).toHaveLength(5);
    expect(words.filter((s) => grades(s).length)).toEqual([]);
  });

  it('the Spanish translations of every anchor shown at rating have none', () => {
    const es = readPo('locales/views/es.po');
    const ids = [...anchorMessages(), ...logFormEffortWords()];
    expect(ids).toHaveLength(10);
    const translated = ids.map((id) => es.get(id));
    expect(translated.every((s) => typeof s === 'string' && s.length > 0)).toBe(
      true
    );
    expect(translated.filter((s) => grades(s).length)).toEqual([]);
  });

  it('catches a planted grading word in each language', () => {
    const planted = `export const X = {
      en: 'Good effort!',
      es: 'Buen esfuerzo.',
      a: \`That was too hard\`,
      b: 'A perfect rating.',
      c: 'Not enough effort.',
      d: 'Demasiado fácil.',
      e: 'Lo hiciste bien.',
      f: 'Higher is better.',
      g: 'Muy alto.',
    };`;
    expect(texts(planted).filter((s) => grades(s).length)).toEqual([
      'Good effort!',
      'Buen esfuerzo.',
      'That was too hard',
      'A perfect rating.',
      'Not enough effort.',
      'Demasiado fácil.',
      'Lo hiciste bien.',
      'Higher is better.',
      'Muy alto.',
    ]);
  });

  // Near-misses the exact-word list let through (the #851 gap), now stems.
  it.each([
    'too easy',
    'perfectly',
    'Bien',
    'Buen',
    'perfecta',
    'suficiente',
    'insuficiente',
    'Wrong',
    'flojo',
    'flojos',
    'floja',
    'flojas',
    'weaker',
    'weakest',
    'nicely',
    'nicer',
    'genial',
    'awesome',
    'increíble',
    'débil',
    'should',
    "shouldn't",
    'harder',
    'easier',
    'try harder',
    'deberías',
    'Debes',
    'debería',
    'más fuerte',
  ])('the RPE additions match %s', (word) => {
    expect(grades(word).length).toBeGreaterThan(0);
  });

  it('catches the planted near-misses in a copy file, in both languages', () => {
    const planted = `export const X = {
      a: 'Eso fue insuficiente.',
      b: 'Piernas flojas hoy.',
      c: 'Un esfuerzo weaker.',
      d: 'Nicely done.',
      e: 'Qué genial.',
      f: 'Awesome rating.',
      g: 'You should rate harder.',
      h: 'Deberías subirlo.',
    };`;
    expect(texts(planted).filter((s) => grades(s).length)).toHaveLength(8);
  });

  it('does not flag plain descriptions', () => {
    expect(
      [
        'Effort 7',
        'Rating saved.',
        'Calificación guardada.',
        'Full conversation, nose-breathing.',
        'Short phrases only.',
      ].filter((s) => grades(s).length)
    ).toEqual([]);
  });
});
