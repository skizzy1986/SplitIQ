import { describe, it, expect } from 'vitest';
import { derivePaceZones } from '../../constants/trainingConfig.js';
import { ZONE_POWER_PCT } from '../../constants/zonePowerPct.js';
import { classifyZone } from '../pace.js';

// #819 S5 (H 44): heart-rate zones arrive beside the power zones and must not
// move them. These pins fail if anything in this slice changes a power band.
describe('power zones are unchanged by heart-rate zones', () => {
  it('derivePaceZones(200) gives the same watt bands', () => {
    expect(
      derivePaceZones(200).map((z) => [z.zone, z.wattsLow, z.wattsHigh])
    ).toEqual([
      ['Recovery', 0, 110],
      ['UT2', 110, 140],
      ['UT1', 140, 160],
      ['AT', 160, 180],
      ['TR', 180, 210],
      ['AN', 210, 260],
    ]);
  });

  it('ZONE_POWER_PCT keeps its shares of CP', () => {
    expect(ZONE_POWER_PCT.map((b) => [b.zone, b.pctLow, b.pctHigh])).toEqual([
      ['Recovery', 0, 0.55],
      ['UT2', 0.55, 0.7],
      ['UT1', 0.7, 0.8],
      ['AT', 0.8, 0.9],
      ['TR', 0.9, 1.05],
      ['AN', 1.05, 1.3],
    ]);
  });

  it('classifyZone gives the same band at each edge', () => {
    expect(
      [109, 110, 139, 140, 160, 180, 209, 210, 300].map((w) =>
        classifyZone(w, 200)
      )
    ).toEqual(['Recovery', 'UT2', 'UT2', 'UT1', 'AT', 'TR', 'TR', 'AN', 'AN']);
  });
});
