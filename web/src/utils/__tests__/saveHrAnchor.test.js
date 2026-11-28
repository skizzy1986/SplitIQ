import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpcMock = vi.fn();
const fromMock = vi.fn();
const captureMock = vi.fn();
vi.mock('../../supabaseClient.js', () => ({
  supabase: {
    rpc: (...a) => rpcMock(...a),
    from: (...a) => fromMock(...a),
  },
}));
vi.mock('../sentry.js', () => ({
  captureError: (...a) => captureMock(...a),
}));
vi.mock('../trainingSettings.js', () => ({
  localIsoDate: () => '2026-11-29',
}));

import {
  parseHrAnchor,
  saveRestingMedian,
  saveTypedHr,
} from '../saveHrAnchor.js';

const LIVE = '00000000-0000-4000-8000-0000000000b1';

beforeEach(() => {
  rpcMock.mockReset();
  fromMock.mockReset();
  captureMock.mockReset();
  rpcMock.mockResolvedValue({ data: { status: 'saved' }, error: null });
});

const ARGS = {
  p_valid_from: '2026-11-29',
  p_rule_id: null,
  p_rule_version: null,
  p_locked: null,
};

describe('saveHrAnchor (#819 S5)', () => {
  it('saves a typed maximum as manual, unvalidated, manual', async () => {
    expect(await saveTypedHr('max_hr', ' 192 ', LIVE)).toEqual({
      ok: true,
      bpm: 192,
    });
    expect(rpcMock).toHaveBeenCalledWith('save_my_hr_anchor', {
      p_key: 'max_hr',
      p_bpm: 192,
      p_source: 'manual',
      p_status: 'unvalidated',
      p_reason: 'manual',
      p_provenance: null,
      p_expected_live_id: LIVE,
      ...ARGS,
    });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('saves a typed resting heart rate with no live row', async () => {
    await saveTypedHr('resting_hr', '48');
    expect(rpcMock.mock.calls[0][1]).toMatchObject({
      p_key: 'resting_hr',
      p_bpm: 48,
      p_expected_live_id: null,
    });
  });

  it('saves the median of three as onboarding, provisional, with its method', async () => {
    await saveRestingMedian(52, LIVE);
    expect(rpcMock).toHaveBeenCalledWith('save_my_hr_anchor', {
      p_key: 'resting_hr',
      p_bpm: 52,
      p_source: 'onboarding',
      p_status: 'provisional',
      p_reason: 'onboarding',
      p_provenance: { method: 'median_of_3' },
      p_expected_live_id: LIVE,
      ...ARGS,
    });
  });

  it('refuses out-of-range numbers without calling the database', async () => {
    for (const [key, raw] of [
      ['max_hr', '119'],
      ['max_hr', '221'],
      ['resting_hr', '29'],
      ['resting_hr', '101'],
      ['resting_hr', '52.5'],
      ['bike_ftp', '200'],
    ]) {
      expect(await saveTypedHr(key, raw)).toEqual({
        ok: false,
        cause: 'invalid',
      });
    }
    expect(rpcMock).not.toHaveBeenCalled();
    expect(parseHrAnchor('max_hr', '220')).toBe(220);
    expect(parseHrAnchor('resting_hr', ' 30 ')).toBe(30);
    expect(parseHrAnchor('resting_hr', '100')).toBe(100);
    for (const v of ['', null, 'abc', '-50', '0', '52.5']) {
      expect(parseHrAnchor('resting_hr', v)).toBeNull();
    }
  });

  it('maps each answer, and unchanged counts as saved', async () => {
    for (const [status, result] of [
      ['unchanged', { ok: true, bpm: 190 }],
      ['stale', { ok: false, cause: 'stale' }],
      ['locked', { ok: false, cause: 'locked' }],
      ['bad_date', { ok: false, cause: 'error' }],
    ]) {
      rpcMock.mockResolvedValueOnce({ data: { status }, error: null });
      expect(await saveTypedHr('max_hr', '190')).toEqual(result);
    }
  });

  it('H42: a failure reports the call and key, never the number', async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'not found' },
    });
    expect(await saveTypedHr('max_hr', '193')).toEqual({
      ok: false,
      cause: 'error',
    });
    rpcMock.mockResolvedValueOnce({ data: { status: 'odd' }, error: null });
    await saveTypedHr('max_hr', '193');
    expect(captureMock).toHaveBeenCalledTimes(2);
    for (const call of captureMock.mock.calls) {
      expect(call[1]).toEqual({
        where: 'saveHrAnchor',
        rpc: 'save_my_hr_anchor',
        key: 'max_hr',
      });
      expect(JSON.stringify(call)).not.toContain('193');
      expect(String(call[0]?.message)).not.toContain('193');
    }
  });
});
