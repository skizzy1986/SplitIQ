// Heart-rate zone bands (#819 S5, H 10). Each band starts at a share of the
// heart-rate reserve (maximum minus resting) above resting, on the British
// Rowing matrix. The bands are half-open and contiguous: a band runs from its
// own start up to one beat below the next band's start, so every reading lands
// in exactly one band. TR has no top; its upper end is a convention, not a
// measured bound, which `convention` marks. There is no AN band.
//
// No imports: scripts/check-zone-bands.mjs loads this file under plain node.
export const HR_ZONE_PCT = [
  { zone: 'UT3', pctLow: 0, convention: false },
  { zone: 'UT2', pctLow: 59, convention: false },
  { zone: 'UT1', pctLow: 67, convention: false },
  { zone: 'AT', pctLow: 75, convention: false },
  { zone: 'TR', pctLow: 85, convention: true },
];

// A number outside these is not a heart-rate reading (H 25): a strap that
// drops out sends 0 or 255.
export const HR_READING_MIN = 30;
export const HR_READING_MAX = 230;

// Below this gap between resting and maximum there are no zones to show.
export const HR_MIN_RESERVE = 20;

// What a person may type for each anchor.
export const MAX_HR_MIN = 120;
export const MAX_HR_MAX = 220;
export const RESTING_HR_MIN = 30;
export const RESTING_HR_MAX = 100;

// Nes et al. (2013): maximum heart rate ≈ 211 − 0.64 × age, kept in
// hundredths so the sum stays in whole numbers.
export const NES_INTERCEPT_X100 = 21100;
export const NES_SLOPE_X100 = 64;
