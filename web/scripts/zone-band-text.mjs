// The matching behind check-zone-bands.mjs, as pure functions so the test can
// feed them text (#819 S5). Text in, { checked, failures } out; nothing read.

// Markdown emphasis lands inside the numbers (`AT **164–185** W`) and the bands
// wrap across lines in at least one document, so normalise before matching:
// drop emphasis and backticks, collapse all whitespace to single spaces.
export const normalise = (s) => s.replace(/[*`]/g, '').replace(/\s+/g, ' ');

// Three real phrasings have to match, so anchor on UT2 and read the next three
// ranges in order rather than assuming where the labels sit:
//   "UT2 113-144 / UT1 144-164 / AT 164-185 W"   labels interleaved
//   "UT2 / UT1 / AT - ... 113-144 / 144-164 / 164-185 W"   labels grouped
//  The separator class must be [\\s\\S], not [^0-9]: the labels themselves contain
//  digits ("UT1", "UT2"), so a no-digits class cannot step over them and the
//  interleaved phrasing never matches. That bug made this guard find 1 band of 3.
const BAND = new RegExp(
  'UT2\\b[\\s\\S]{0,200}?' +
    '(\\d{1,4})[–-](\\d{1,4})[\\s\\S]{0,40}?' +
    '(\\d{1,4})[–-](\\d{1,4})[\\s\\S]{0,40}?' +
    '(\\d{1,4})[–-](\\d{1,4})\\s*W',
  'g'
);

// Rowing power bands (watts) against derivePaceZones(cp).
export function checkPowerBands(text, rel, derivePaceZones) {
  const failures = [];
  let checked = 0;
  for (const m of text.matchAll(BAND)) {
    //  A band statement names all three zones. Prose that merely mentions
    //  "UT1/UT2" (there is plenty) must not be read as a published band.
    if (!/\bAT\b/.test(m[0]) || !/\bUT1\b/.test(m[0])) continue;

    //  Derive against the CP the document itself quotes, so a doc written for a
    //  different anchor is not reported as wrong when it is merely historical.
    //  Both approximation signs count. The design-side mirrors are committed
    //  verbatim and write "CP ≈ 205W"; a tilde-only class reads that as quoting
    //  no CP at all and fails a document whose bands are in fact correct — and
    //  the mirror cannot be hand-edited to suit the guard.
    const cpMatch = text
      .slice(0, m.index)
      .match(/[~≈]\s?(\d{2,4})\s?W(?![^ ]*\/)/g);
    const cp = cpMatch
      ? Number(cpMatch[cpMatch.length - 1].match(/\d+/)[0])
      : null;
    if (!cp) {
      failures.push(
        `${rel} publishes UT2/UT1/AT bands but names no CP to derive them from`
      );
      continue;
    }

    checked += 1;
    const zones = derivePaceZones(cp);
    const claimed = m.slice(1, 7).map(Number);

    ['UT2', 'UT1', 'AT'].forEach((name, i) => {
      const z = zones.find((x) => x.zone === name);
      const [lo, hi] = [claimed[i * 2], claimed[i * 2 + 1]];
      if (z.wattsLow !== lo || z.wattsHigh !== hi) {
        failures.push(
          `${rel} gives ${name} as ${lo}-${hi} W; derivePaceZones(${cp}) yields ` +
            `${z.wattsLow}-${z.wattsHigh}`
        );
      }
    });
  }
  return { checked, failures };
}

// Heart-rate bands written as shares of the heart-rate reserve, e.g.
// "UT2 59–67% HRR", against HR_ZONE_PCT. A percentage band counts only near a
// mention of the reserve, so a power band written in % of CP is not read as
// one. TR's start ("TR 85%+", "TR >85%") is checked too.
const HRR = /\bHRR\b|heart[- ]rate reserve/gi;
const HR_RANGE =
  /\b(UT2|UT1|AT)\b[^0-9%.]{0,20}?(\d{1,3})\s*%?\s*[–-]\s*(\d{1,3})\s*%/g;
const HR_TOP = /\bTR\b[^0-9%.]{0,20}?(?:[>≥]\s*)?(\d{1,3})\s*%/g;
const WINDOW = 300;

export function checkHrBands(text, rel, bands) {
  const failures = [];
  let checked = 0;
  const near = [...text.matchAll(HRR)].map((m) => m.index);
  const inContext = (i) => near.some((n) => Math.abs(n - i) <= WINDOW);
  const startOf = (zone) => bands.find((b) => b.zone === zone)?.pctLow;
  const nextOf = (zone) => {
    const i = bands.findIndex((b) => b.zone === zone);
    return bands[i + 1]?.pctLow;
  };
  for (const m of text.matchAll(HR_RANGE)) {
    if (!inContext(m.index)) continue;
    checked += 1;
    const [, zone, lo, hi] = m;
    if (Number(lo) !== startOf(zone) || Number(hi) !== nextOf(zone)) {
      failures.push(
        `${rel} gives ${zone} as ${lo}-${hi}% of heart-rate reserve; ` +
          `HR_ZONE_PCT yields ${startOf(zone)}-${nextOf(zone)}%`
      );
    }
  }
  for (const m of text.matchAll(HR_TOP)) {
    if (!inContext(m.index)) continue;
    checked += 1;
    if (Number(m[1]) !== startOf('TR')) {
      failures.push(
        `${rel} starts TR at ${m[1]}% of heart-rate reserve; ` +
          `HR_ZONE_PCT starts it at ${startOf('TR')}%`
      );
    }
  }
  return { checked, failures };
}
