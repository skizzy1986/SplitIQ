import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';
import {
  parseDurationTenths,
  concept2Eligibility,
  concept2PushState,
} from '../concept2.js';
import { isConcept2Enabled } from '../concept2Flag.js';
import {
  CONCEPT2_LEASE_MS,
  CONCEPT2_WEIGHT_CLASSES,
} from '../../constants/concept2.js';

const live = {
  isErg: true,
  source: 'bluetooth',
  status: 'logged',
  distance_m: 5000,
  duration: '20:31',
};

describe('parseDurationTenths (same rules as the Deno mapper)', () => {
  it('reads formatElapsed MM:SS, minutes past 99 included', () => {
    expect(parseDurationTenths('20:31')).toBe(12310);
    expect(parseDurationTenths('05:00')).toBe(3000);
    expect(parseDurationTenths('120:00')).toBe(72000);
  });
  it('reads H:MM:SS', () => {
    expect(parseDurationTenths('1:02:03')).toBe(37230);
  });
  it('refuses anything else, and zero', () => {
    for (const bad of [
      '20:60',
      '60min',
      '20:3',
      '1:60:00',
      '',
      null,
      undefined,
      45,
      '00:00',
      '20:31.5',
    ]) {
      expect(parseDurationTenths(bad)).toBe(null);
    }
  });
});

describe('concept2Eligibility (AC2, AC10)', () => {
  it('accepts a live PM5 session with a distance and a readable time', () => {
    expect(concept2Eligibility(live)).toEqual({ eligible: true, reason: null });
  });
  it('refuses anything not rowed live and saved by SplitIQ', () => {
    expect(concept2Eligibility({ ...live, isErg: false }).reason).toBe(
      'not_eligible'
    );
    expect(concept2Eligibility({ ...live, source: 'portal' }).reason).toBe(
      'not_eligible'
    );
    expect(concept2Eligibility({ ...live, status: 'completed' }).reason).toBe(
      'not_eligible'
    );
    expect(concept2Eligibility(undefined).reason).toBe('not_eligible');
  });
  it('refuses a null, zero or fractional distance', () => {
    for (const d of [null, undefined, 0, -5, 12.5, '5000']) {
      expect(concept2Eligibility({ ...live, distance_m: d })).toEqual({
        eligible: false,
        reason: 'no_distance',
      });
    }
  });
  it('refuses an unparseable duration', () => {
    expect(concept2Eligibility({ ...live, duration: '60min' })).toEqual({
      eligible: false,
      reason: 'duration_unparseable',
    });
  });
});

describe('concept2PushState', () => {
  const now = Date.parse('2026-12-21T10:00:00Z');
  const ago = (ms) => new Date(now - ms).toISOString();
  it('no row is not sent', () => {
    expect(concept2PushState(null, now)).toBe('not_sent');
  });
  it('reads sent and failed rows as they are', () => {
    expect(concept2PushState({ status: 'sent' }, now)).toBe('sent');
    expect(concept2PushState({ status: 'failed' }, now)).toBe('failed');
  });
  it('a sending row inside its lease is sending; past it, failed', () => {
    expect(
      concept2PushState(
        { status: 'sending', attempt_started_at: ago(CONCEPT2_LEASE_MS - 1) },
        now
      )
    ).toBe('sending');
    expect(
      concept2PushState(
        { status: 'sending', attempt_started_at: ago(CONCEPT2_LEASE_MS + 1) },
        now
      )
    ).toBe('failed');
  });
});

describe('constants', () => {
  it('the lease equals the server LEASE_S', () => {
    const config = readFileSync(
      resolve(cwd(), '../supabase/functions/_shared/concept2/config.ts'),
      'utf8'
    );
    const m = /export const LEASE_S = (\d+);/.exec(config);
    expect(m).not.toBe(null);
    expect(CONCEPT2_LEASE_MS).toBe(Number(m[1]) * 1000);
  });
  it('weight classes are H and L', () => {
    expect(CONCEPT2_WEIGHT_CLASSES).toEqual(['H', 'L']);
  });
});

describe('isConcept2Enabled', () => {
  it('is on only for the exact string true', () => {
    expect(isConcept2Enabled({ VITE_CONCEPT2_ENABLED: 'true' })).toBe(true);
    expect(isConcept2Enabled({ VITE_CONCEPT2_ENABLED: 'TRUE' })).toBe(false);
    expect(isConcept2Enabled({ VITE_CONCEPT2_ENABLED: '1' })).toBe(false);
    expect(isConcept2Enabled({})).toBe(false);
    expect(isConcept2Enabled(undefined)).toBe(false);
  });
});
