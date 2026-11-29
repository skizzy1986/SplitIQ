import { describe, expect, it, vi } from 'vitest';

const captureError = vi.hoisted(() => vi.fn());
vi.mock('../sentry.js', () => ({ captureError }));

import { createDashboardQueryClient } from '../dashboardQueryClient.js';

describe('createDashboardQueryClient', () => {
  it('keeps the settings main.jsx used to carry', () => {
    const { queries } = createDashboardQueryClient().getDefaultOptions();
    expect(queries).toEqual({
      staleTime: 60_000,
      retry: 2,
      refetchOnWindowFocus: false,
    });
  });

  it('returns a new client each call, so callers own their cache', () => {
    expect(createDashboardQueryClient()).not.toBe(createDashboardQueryClient());
  });

  it('reports a failed query through the QueryCache sink', async () => {
    captureError.mockClear();
    const client = createDashboardQueryClient();
    const boom = new Error('read failed');
    await expect(
      client.fetchQuery({
        queryKey: ['vitals'],
        queryFn: () => Promise.reject(boom),
        retry: false,
      })
    ).rejects.toBe(boom);
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(boom, {
      source: 'react-query',
      kind: 'query',
      queryKey: ['vitals'],
    });
  });

  it('reports a failed mutation through the MutationCache sink', async () => {
    captureError.mockClear();
    const client = createDashboardQueryClient();
    const boom = new Error('write failed');
    await expect(
      client
        .getMutationCache()
        .build(client, {
          mutationKey: ['log-session'],
          mutationFn: () => Promise.reject(boom),
        })
        .execute()
    ).rejects.toBe(boom);
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(boom, {
      source: 'react-query',
      kind: 'mutation',
      mutationKey: ['log-session'],
    });
  });
});
