// @vitest-environment node
//
// #819 S5 (Gate 2 decision 6): the heart-rate zone words describe how a zone
// feels and never grade a number or the person. This collects every string in
// the copy file and in the files that render it, in both languages, and fails
// on a grading stem (the stems and helpers are in scripts/gradingWords.mjs).
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HR_ZONE_COPY } from '../../src/constants/hrZoneCopy.js';
import { grades, rendered, texts } from '../gradingWords.mjs';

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

// Variants the previous literal list missed, plus the original planted words.
const VARIANTS = [
  'high',
  'High',
  'HIGH',
  'Higher',
  'higher',
  'highest',
  'risky',
  'risk',
  'risks',
  'riskier',
  'optimal',
  'Optimal',
  'optimum',
  'optimally',
  'suboptimal',
  'sub-optimal',
  'muy alta',
  'Muy alta',
  'muy alto',
  'muy altos',
  'muy altas',
  'alta',
  'alto',
  'altos',
  'altas',
  'mejor',
  'Mejor',
  'mejores',
  'mejorar',
  'mejora',
  'riesgo',
  'riesgos',
  'riesgoso',
  'riesgosa',
  'arriesgado',
  'arriesgada',
  'peor',
  'peores',
  'bajo',
  'baja',
  'ideal',
  'óptimo',
  'óptima',
  'elevada',
  'elevado',
  'elevated',
  'better',
  'worse',
  'best',
  'worst',
  'lower',
  'low',
];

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
      higher: 'A Higher peak is best.',
      optimum: 'The optimum, and suboptimal, zone.',
      altos: 'Zonas muy altas o altos.',
      mejorar: 'Mejores que mejorar.',
      riesgoso: 'Es riesgoso o arriesgado.',
      optimo: 'Un valor óptimo es peor.',
    };`;
    const hits = texts(planted).filter((s) => grades(s).length);
    expect(hits.length).toBeGreaterThan(0);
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
      'A Higher peak is best.',
      'The optimum, and suboptimal, zone.',
      'Zonas muy altas o altos.',
      'Mejores que mejorar.',
      'Es riesgoso o arriesgado.',
      'Un valor óptimo es peor.',
    ]);
  });

  // Mutation checks: if a stem is dropped, the matching variants fail,
  // even if the planted paragraph above is also edited.
  it.each(VARIANTS)('the list itself matches the planted word %s', (word) => {
    expect(grades(word).length).toBeGreaterThan(0);
  });
});
