import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';

// What this pins (#467): main.jsx used to pull the dashboard bootstrap into
// the shared first-paint chunk. RouteRoot.noDashboardBoot.test.jsx covers
// what RouteRoot reaches; this covers the entry file itself. A size-budget
// guard is a follow-up (decision 3): about 12 KB of squat/row slack would
// still let a revert pass npm run size.
const MAIN = readFileSync(resolve(cwd(), 'src/main.jsx'), 'utf8');

function importPaths(src) {
  return [...src.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map(
    (m) => m[1]
  );
}

const FORBIDDEN =
  /react-query|dashboardNativeBoot|dashboardQueryClient|DashboardProviders|nativeBluetooth|notifications|@capacitor|@capgo/;

describe('main.jsx stays free of the dashboard bootstrap', () => {
  it('is the web entry we think it is', () => {
    expect(MAIN).toContain("from './RouteRoot.jsx'");
    expect(importPaths(MAIN).length).toBeGreaterThan(0);
  });

  it('imports nothing matching the dashboard bootstrap', () => {
    const offenders = importPaths(MAIN).filter((path) => FORBIDDEN.test(path));
    expect(offenders).toEqual([]);
  });
});
