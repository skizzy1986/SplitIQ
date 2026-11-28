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

import { logRestingHr } from '../logRestingHr.js';

beforeEach(() => {
  rpcMock.mockReset();
  fromMock.mockReset();
  captureMock.mockReset();
  rpcMock.mockResolvedValue({ data: { status: 'saved' }, error: null });
});

describe('logRestingHr (#819 S5)', () => {
  it("saves one reading for today's local date through log_my_resting_hr", async () => {
    expect(await logRestingHr('52')).toEqual({ ok: true, bpm: 52 });
    expect(rpcMock).toHaveBeenCalledWith('log_my_resting_hr', {
      p_date: '2026-11-29',
      p_bpm: 52,
    });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('refuses a number outside 30–100 without calling the database', async () => {
    for (const raw of ['29', '101', '', '52.5', '255', '0']) {
      expect(await logRestingHr(raw)).toEqual({ ok: false, cause: 'invalid' });
    }
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('H42: a failure reports the call, never the number', async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: '22023', message: 'bad' },
    });
    expect(await logRestingHr('57')).toEqual({ ok: false, cause: 'error' });
    rpcMock.mockResolvedValueOnce({ data: { status: 'odd' }, error: null });
    expect(await logRestingHr('57')).toEqual({ ok: false, cause: 'error' });
    expect(captureMock).toHaveBeenCalledTimes(2);
    for (const call of captureMock.mock.calls) {
      expect(call[1]).toEqual({
        where: 'logRestingHr',
        rpc: 'log_my_resting_hr',
      });
      expect(JSON.stringify(call)).not.toContain('57');
      expect(String(call[0]?.message)).not.toContain('57');
    }
  });
});
