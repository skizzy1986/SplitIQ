import { describe, it, expect } from 'vitest';
import { RPE_COPY, rpeCopyFor } from '../rpeCopy.js';

describe('rpeCopy (#819 S6)', () => {
  it('English and Spanish have exactly the same keys', () => {
    expect(Object.keys(RPE_COPY.es).sort()).toEqual(
      Object.keys(RPE_COPY.en).sort()
    );
  });

  it.each(Object.keys(RPE_COPY.en))(
    '%s has the same kind of value in both languages, and none is empty',
    (key) => {
      const en = RPE_COPY.en[key];
      const es = RPE_COPY.es[key];
      expect(typeof es).toBe(typeof en);
      if (typeof en === 'function') {
        expect(en(7)).toMatch(/7/);
        expect(es(7)).toMatch(/7/);
        expect(es(7)).not.toBe(en(7));
      } else {
        expect(en.trim()).not.toBe('');
        expect(es.trim()).not.toBe('');
        expect(es).not.toBe(en);
      }
    }
  );

  it('picks Spanish for es and es-CO, and English for everything else', () => {
    expect(rpeCopyFor('es')).toBe(RPE_COPY.es);
    expect(rpeCopyFor('es-CO')).toBe(RPE_COPY.es);
    expect(rpeCopyFor('ES-co')).toBe(RPE_COPY.es);
    expect(rpeCopyFor('en')).toBe(RPE_COPY.en);
    expect(rpeCopyFor('en-AU')).toBe(RPE_COPY.en);
    expect(rpeCopyFor('esperanto')).toBe(RPE_COPY.en);
    expect(rpeCopyFor(undefined)).toBe(RPE_COPY.en);
    expect(rpeCopyFor(null)).toBe(RPE_COPY.en);
  });
});
