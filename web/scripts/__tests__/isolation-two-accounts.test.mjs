import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEV_PROJECT_REF,
  PRODUCTION_PROJECT_REF,
  assertSafeTarget,
  projectRefFromUrl,
  sourceHasForbiddenRead,
} from '../isolation-two-accounts.mjs';

const SOURCE = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '../isolation-two-accounts.mjs'
  ),
  'utf8'
);

describe('assertSafeTarget', () => {
  it('refuses the production project', () => {
    expect(() =>
      assertSafeTarget(`https://${PRODUCTION_PROJECT_REF}.supabase.co`)
    ).toThrow(/refused/);
  });

  it('refuses anything that is not SplitIQ dev', () => {
    expect(() => assertSafeTarget('https://example.supabase.co')).toThrow(
      /not the SplitIQ dev project/
    );
    expect(() => assertSafeTarget('')).toThrow(/missing or invalid/);
    expect(() => assertSafeTarget('not a url')).toThrow(/missing or invalid/);
  });

  it('accepts only the dev project', () => {
    expect(assertSafeTarget(`https://${DEV_PROJECT_REF}.supabase.co`)).toBe(
      DEV_PROJECT_REF
    );
  });
});

describe('projectRefFromUrl', () => {
  it('reads the project ref from a supabase host', () => {
    expect(
      projectRefFromUrl(`https://${PRODUCTION_PROJECT_REF}.supabase.co`)
    ).toBe(PRODUCTION_PROJECT_REF);
  });
});

describe('source guard', () => {
  it('does not read sessions, strava_* or backup_snapshots', () => {
    expect(sourceHasForbiddenRead(SOURCE)).toBe(false);
    expect(SOURCE).toContain('sessions_no_strava');
    expect(SOURCE).toContain('clear_my_sample_data');
    expect(SOURCE).toMatch(
      /no foreign key from sessions or strength_workouts/i
    );
  });

  it('does not insert into the generated date_iso column', () => {
    expect(SOURCE).not.toMatch(/date_iso:\s*date/);
  });
});
