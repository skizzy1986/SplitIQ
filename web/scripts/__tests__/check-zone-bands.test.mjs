// @vitest-environment node
//
// The zone-band guard (#819 S5): rowing power bands against derivePaceZones,
// and heart-rate bands written as shares of the heart-rate reserve against
// HR_ZONE_PCT.
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkHrBands,
  checkPowerBands,
  normalise,
} from '../zone-band-text.mjs';
import { derivePaceZones } from '../../src/constants/trainingConfig.js';
import { HR_ZONE_PCT } from '../../src/constants/hrZones.js';

const here = dirname(fileURLToPath(import.meta.url));

describe('check:zones', () => {
  it('passes on the repo, and still reports the power-band count', () => {
    const out = execFileSync(
      'node',
      [resolve(here, '../check-zone-bands.mjs')],
      { encoding: 'utf8' }
    );
    expect(out).toMatch(
      /^check:zones: \d+ published zone band\(s\) across \d+ tracked markdown files match derivePaceZones; \d+ published heart-rate band\(s\) match HR_ZONE_PCT\.$/m
    );
  });

  it('power bands: correct prose passes, drifted prose fails', () => {
    const good = normalise(
      'CP ≈ 200W. UT2 110-140 / UT1 140-160 / AT 160-180 W'
    );
    expect(checkPowerBands(good, 'a.md', derivePaceZones)).toEqual({
      checked: 1,
      failures: [],
    });
    const bad = normalise('CP ~200W. UT2 110-140 / UT1 140-160 / AT 160-200 W');
    const r = checkPowerBands(bad, 'b.md', derivePaceZones);
    expect(r.failures).toEqual([
      'b.md gives AT as 160-200 W; derivePaceZones(200) yields 160-180',
    ]);
  });

  it('heart-rate bands: correct prose passes', () => {
    const text = normalise(
      'Zones use heart-rate reserve (HRR): UT2 59–67%, UT1 67–75%, AT 75–85%, TR >85%.'
    );
    expect(checkHrBands(text, 'c.md', HR_ZONE_PCT)).toEqual({
      checked: 4,
      failures: [],
    });
  });

  it('heart-rate bands: drifted prose fails, one line per band', () => {
    const text = normalise(
      'Of heart rate reserve: UT2 60-70% and **UT1** 67-75 % then TR 90%+'
    );
    expect(checkHrBands(text, 'd.md', HR_ZONE_PCT).failures).toEqual([
      'd.md gives UT2 as 60-70% of heart-rate reserve; HR_ZONE_PCT yields 59-67%',
      'd.md starts TR at 90% of heart-rate reserve; HR_ZONE_PCT starts it at 85%',
    ]);
  });

  it('a percentage band with no mention of the reserve is not read as one', () => {
    const text = normalise('Power: UT2 55-70% of CP, UT1 70-80%.');
    expect(checkHrBands(text, 'e.md', HR_ZONE_PCT)).toEqual({
      checked: 0,
      failures: [],
    });
  });
});
