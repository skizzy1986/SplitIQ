import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpcMock = vi.fn();
const captureMock = vi.fn();
vi.mock('../../supabaseClient.js', () => ({
  supabase: { rpc: (...a) => rpcMock(...a) },
}));
vi.mock('../sentry.js', () => ({
  captureError: (...a) => captureMock(...a),
}));

import { isRpe, parseAvgHr, rateMySession } from '../rateMySession.js';

const answer = (status) => ({ data: { status }, error: null });

beforeEach(() => {
  rpcMock.mockReset();
  captureMock.mockReset();
  rpcMock.mockResolvedValue(answer('saved'));
});

describe('rateMySession (#819 S6)', () => {
  it('sends exactly the rating and a null heart rate when none is given', async () => {
    expect(await rateMySession(42, 6)).toEqual({ ok: true });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith('rate_my_session', {
      p_id: 42,
      p_srpe: 6,
      p_avg_hr: null,
    });
  });

  it('sends a typed average heart rate as a whole number', async () => {
    expect(await rateMySession(7, 3, { avgHr: ' 142 ' })).toEqual({ ok: true });
    expect(rpcMock).toHaveBeenCalledWith('rate_my_session', {
      p_id: 7,
      p_srpe: 3,
      p_avg_hr: 142,
    });
  });

  it('treats a blank heart rate as none', async () => {
    await rateMySession(7, 3, { avgHr: '   ' });
    expect(rpcMock.mock.calls[0][1].p_avg_hr).toBeNull();
  });

  it.each([1, 10])('accepts the end value %s', async (rpe) => {
    expect(await rateMySession(1, rpe)).toEqual({ ok: true });
    expect(rpcMock.mock.calls[0][1].p_srpe).toBe(rpe);
  });

  it.each([30, 230])('accepts the heart-rate end value %s', async (hr) => {
    expect(await rateMySession(1, 5, { avgHr: hr })).toEqual({ ok: true });
    expect(rpcMock.mock.calls[0][1].p_avg_hr).toBe(hr);
  });

  it.each([0, 11, 5.5, NaN, null, undefined, '5', -1])(
    'refuses the rating %s before any call (0 is never sent)',
    async (rpe) => {
      expect(await rateMySession(1, rpe)).toEqual({
        ok: false,
        cause: 'invalid',
      });
      expect(rpcMock).not.toHaveBeenCalled();
    }
  );

  it.each([29, 231, 255, 0, '12.5', '1e2', 'abc', '-60'])(
    'refuses the heart rate %s before any call',
    async (hr) => {
      expect(await rateMySession(1, 5, { avgHr: hr })).toEqual({
        ok: false,
        cause: 'invalid',
      });
      expect(rpcMock).not.toHaveBeenCalled();
    }
  );

  it.each([0, -3, 1.5, null, 'x', Number.MAX_SAFE_INTEGER + 2])(
    'refuses the session id %s before any call',
    async (id) => {
      expect(await rateMySession(id, 5)).toEqual({
        ok: false,
        cause: 'invalid',
      });
      expect(rpcMock).not.toHaveBeenCalled();
    }
  );

  it.each(['not_found', 'not_completed'])(
    "reports '%s' as gone, without an error report",
    async (status) => {
      rpcMock.mockResolvedValue(answer(status));
      expect(await rateMySession(9, 4)).toEqual({ ok: false, cause: 'gone' });
      expect(rpcMock).toHaveBeenCalledTimes(1);
      expect(captureMock).not.toHaveBeenCalled();
    }
  );

  it('retries once with the rating alone when the session is Strava-linked', async () => {
    rpcMock
      .mockResolvedValueOnce(answer('linked'))
      .mockResolvedValueOnce(answer('saved'));
    expect(await rateMySession(9, 4, { avgHr: 150 })).toEqual({
      ok: true,
      hrKept: true,
    });
    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(rpcMock.mock.calls[0][1]).toEqual({
      p_id: 9,
      p_srpe: 4,
      p_avg_hr: 150,
    });
    expect(rpcMock.mock.calls[1][1]).toEqual({
      p_id: 9,
      p_srpe: 4,
      p_avg_hr: null,
    });
  });

  it('does not retry a second time when the retry also answers linked', async () => {
    rpcMock.mockResolvedValue(answer('linked'));
    expect(await rateMySession(9, 4, { avgHr: 150 })).toEqual({
      ok: false,
      cause: 'error',
    });
    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(captureMock).toHaveBeenCalledTimes(1);
  });

  it('reports a failed retry as gone when the row went away in between', async () => {
    rpcMock
      .mockResolvedValueOnce(answer('linked'))
      .mockResolvedValueOnce(answer('not_found'));
    expect(await rateMySession(9, 4, { avgHr: 150 })).toEqual({
      ok: false,
      cause: 'gone',
    });
  });

  it('reports an RPC error with the call only, never a value', async () => {
    const error = { code: 'PGRST202', message: 'nope' };
    rpcMock.mockResolvedValue({ data: null, error });
    expect(await rateMySession(123456, 8, { avgHr: 171 })).toEqual({
      ok: false,
      cause: 'error',
    });
    expect(captureMock).toHaveBeenCalledTimes(1);
    expect(captureMock).toHaveBeenCalledWith(error, {
      where: 'rateMySession',
      rpc: 'rate_my_session',
    });
    const sent = JSON.stringify(captureMock.mock.calls[0][1]);
    expect(sent).not.toMatch(/123456|171|\b8\b/);
  });

  it('reports a rejected call as an error with the call only, and does not throw', async () => {
    const boom = new Error('network down');
    rpcMock.mockRejectedValue(boom);
    await expect(rateMySession(123456, 8, { avgHr: 171 })).resolves.toEqual({
      ok: false,
      cause: 'error',
    });
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(captureMock).toHaveBeenCalledTimes(1);
    expect(captureMock).toHaveBeenCalledWith(boom, {
      where: 'rateMySession',
      rpc: 'rate_my_session',
    });
    expect(JSON.stringify(captureMock.mock.calls[0][1])).not.toMatch(
      /123456|171/
    );
  });

  it('reports a call that rejects on the retry as an error, after the first answered linked', async () => {
    rpcMock
      .mockResolvedValueOnce(answer('linked'))
      .mockRejectedValueOnce(new Error('gone'));
    expect(await rateMySession(9, 4, { avgHr: 150 })).toEqual({
      ok: false,
      cause: 'error',
    });
    expect(captureMock).toHaveBeenCalledTimes(1);
  });

  it('reports an answer other than saved, with no value in the context', async () => {
    rpcMock.mockResolvedValue({ data: null, error: null });
    expect(await rateMySession(55, 2)).toEqual({ ok: false, cause: 'error' });
    expect(captureMock).toHaveBeenCalledTimes(1);
    expect(captureMock.mock.calls[0][1]).toEqual({
      where: 'rateMySession',
      rpc: 'rate_my_session',
    });
  });
});

describe('isRpe and parseAvgHr', () => {
  it('isRpe takes whole numbers from 1 to 10 only', () => {
    expect([0, 1, 10, 11, 2.5].map(isRpe)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });

  it('parseAvgHr: blank is null, 30 to 230 is the number, else refused', () => {
    expect(parseAvgHr('')).toBeNull();
    expect(parseAvgHr(null)).toBeNull();
    expect(parseAvgHr('30')).toBe(30);
    expect(parseAvgHr(230)).toBe(230);
    expect(parseAvgHr('29')).toBeUndefined();
    expect(parseAvgHr('231')).toBeUndefined();
    expect(parseAvgHr('1000')).toBeUndefined();
  });
});
