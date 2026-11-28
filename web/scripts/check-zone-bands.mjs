// Guards every published rowing zone band against the code that derives it.
//
// The bands come from derivePaceZones(cp) — they are not constants, they move
// whenever the rowing_cp anchor is revalidated. Anything written into prose is a
// snapshot, and snapshots do not recompute themselves.
//
// This is not hypothetical. The same wrong AT ceiling of 205 W — the CP anchor
// restated as the band's top, where CP sits a line above in every one of them —
// reached three separate documents:
//
//   CLAUDE.md                        fixed in #266
//   web/.design-sync/CLAUDE.md       fixed in #268
//   coach/CODE_TO_COACH_HANDOVER.md  fixed in #275
//
// #266 fixed one copy and missed the other two because it grepped one file.
// #268 caught the second only because check:design-sync had grown a zone check
// by then — and missed the third because that check scanned .design-sync/ only.
// Scanning every tracked markdown file is what closes the class.
//
// Heart-rate bands written as shares of the heart-rate reserve are checked
// against HR_ZONE_PCT the same way (#819 S5). The matching lives in
// zone-band-text.mjs so a test can feed it text.
//
//   npm run check:zones
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkHrBands, checkPowerBands, normalise } from './zone-band-text.mjs';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(webRoot, '..');

const configPath = join(webRoot, 'src/constants/trainingConfig.js');
if (!existsSync(configPath)) {
  console.error('check:zones: src/constants/trainingConfig.js is missing.');
  process.exit(1);
}
const { derivePaceZones } = await import(pathToFileURL(configPath).href);

let files;
try {
  files = execFileSync('git', ['ls-files', '*.md'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
} catch (e) {
  console.error(`check:zones: could not list tracked markdown — ${e.message}`);
  process.exit(1);
}

const hrPath = join(webRoot, 'src/constants/hrZones.js');
if (!existsSync(hrPath)) {
  console.error('check:zones: src/constants/hrZones.js is missing.');
  process.exit(1);
}
const { HR_ZONE_PCT } = await import(pathToFileURL(hrPath).href);

const failures = [];
let checked = 0;
let hrChecked = 0;

for (const rel of files) {
  const text = normalise(readFileSync(join(repoRoot, rel), 'utf8'));
  const power = checkPowerBands(text, rel, derivePaceZones);
  const hr = checkHrBands(text, rel, HR_ZONE_PCT);
  checked += power.checked;
  hrChecked += hr.checked;
  failures.push(...power.failures, ...hr.failures);
}

if (failures.length) {
  console.error('\nzone band guard FAILED\n');
  for (const f of failures) console.error(`  ✗ ${f}\n`);
  console.error(
    'A zone band written into prose has drifted from the code.\n\n' +
      'Heart-rate bands come from HR_ZONE_PCT in src/constants/hrZones.js.\n' +
      'The bands are derived from the live rowing_cp anchor by derivePaceZones();\n' +
      'they are not constants. Either correct the prose to what the function\n' +
      'returns at the CP that document quotes, or stop publishing watt figures\n' +
      'there and point at derivePaceZones(cp) instead.\n'
  );
  process.exit(1);
}

console.log(
  `check:zones: ${checked} published zone band(s) across ${files.length} tracked ` +
    'markdown files match derivePaceZones; ' +
    `${hrChecked} published heart-rate band(s) match HR_ZONE_PCT.`
);
