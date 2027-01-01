import { describe, it, expect, vi } from 'vitest';
import {
  readConcept2Callback,
  concept2CallbackMessage,
  clearConcept2CallbackFromUrl,
  describeConcept2CallbackReason,
  CONCEPT2_CALLBACK_REASON_MESSAGES,
} from '../concept2Callback.js';

describe('readConcept2Callback (AC1)', () => {
  it('reads the outcome from location.search, where the callback puts it', () => {
    expect(
      readConcept2Callback({ search: '?concept2=connected', hash: '' })
    ).toEqual({ status: 'connected', reason: null });
    expect(
      readConcept2Callback({
        search: '?concept2=error&reason=exchange',
        hash: '#/settings',
      })
    ).toEqual({ status: 'error', reason: 'exchange' });
  });
  it('reads it from the hash tail too', () => {
    expect(
      readConcept2Callback({
        search: '',
        hash: '#/settings?concept2=error&reason=state',
      })
    ).toEqual({ status: 'error', reason: 'state' });
  });
  it('ignores a Strava return, an unknown value and no location', () => {
    expect(
      readConcept2Callback({ search: '?strava=connected', hash: '' })
    ).toBe(null);
    expect(readConcept2Callback({ search: '?concept2=maybe', hash: '' })).toBe(
      null
    );
    expect(readConcept2Callback(null)).toBe(null);
  });
});

describe('concept2CallbackMessage', () => {
  it('confirms a connection', () => {
    const m = concept2CallbackMessage({ status: 'connected', reason: null });
    expect(m).toEqual({
      tone: 'positive',
      text: 'Concept2 Logbook connected.',
    });
  });
  it('treats a declined consent as a choice, not a fault', () => {
    const m = concept2CallbackMessage({ status: 'error', reason: 'denied' });
    expect(m.tone).toBe('muted');
    expect(m.text).toMatch(/cancelled/);
  });
  it('gives every reason the callback emits its own words', () => {
    for (const reason of ['method', 'state', 'code', 'exchange', 'server']) {
      const m = concept2CallbackMessage({ status: 'error', reason });
      expect(m.tone).toBe('critical');
      expect(m.text).toContain(describeConcept2CallbackReason(reason));
      expect(describeConcept2CallbackReason(reason)).not.toBe(
        describeConcept2CallbackReason('unknown')
      );
    }
    expect(Object.keys(CONCEPT2_CALLBACK_REASON_MESSAGES).sort()).toEqual(
      ['code', 'exchange', 'method', 'server', 'state', 'unknown'].sort()
    );
  });
  it('falls back for an unknown or inherited reason', () => {
    const unknown = describeConcept2CallbackReason('unknown');
    expect(describeConcept2CallbackReason('toString')).toBe(unknown);
    expect(describeConcept2CallbackReason(null)).toBe(unknown);
  });
  it('is null without a callback', () => {
    expect(concept2CallbackMessage(null)).toBe(null);
  });
});

describe('clearConcept2CallbackFromUrl', () => {
  it('strips the params from search and hash, keeping the rest', () => {
    const replaceState = vi.fn();
    clearConcept2CallbackFromUrl({
      location: {
        pathname: '/',
        search: '?concept2=error&reason=state&x=1',
        hash: '#/settings?concept2=error&y=2',
      },
      history: { replaceState },
    });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?x=1#/settings?y=2');
  });
  it('does nothing without a window', () => {
    expect(() => clearConcept2CallbackFromUrl(undefined)).not.toThrow();
  });
});
