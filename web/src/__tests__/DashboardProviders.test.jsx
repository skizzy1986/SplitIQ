import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';

const captureError = vi.hoisted(() => vi.fn());
vi.mock('../utils/sentry.js', () => ({ captureError }));

import DashboardProviders from '../DashboardProviders.jsx';

function Probe({ into }) {
  into.push(useQueryClient());
  return null;
}

describe('DashboardProviders', () => {
  it('provides the dashboard client, with its configured defaults', () => {
    const seen = [];
    render(
      <DashboardProviders>
        <Probe into={seen} />
      </DashboardProviders>
    );
    expect(seen[0]).toBeInstanceOf(QueryClient);
    expect(seen[0].getDefaultOptions().queries).toEqual({
      staleTime: 60_000,
      retry: 2,
      refetchOnWindowFocus: false,
    });
  });

  it('gives every mount the same client, so the cache outlives a remount', () => {
    const seen = [];
    const first = render(
      <DashboardProviders>
        <Probe into={seen} />
      </DashboardProviders>
    );
    first.unmount();
    render(
      <DashboardProviders>
        <Probe into={seen} />
      </DashboardProviders>
    );
    expect(seen[seen.length - 1]).toBe(seen[0]);
  });

  it('reuses the client above it instead of providing its own', () => {
    const outer = new QueryClient();
    const seen = [];
    render(
      <QueryClientProvider client={outer}>
        <DashboardProviders>
          <Probe into={seen} />
        </DashboardProviders>
      </QueryClientProvider>
    );
    expect(seen[0]).toBe(outer);
  });

  it('reports a failed query through the QueryCache sink on the provided client', async () => {
    captureError.mockClear();
    const seen = [];
    render(
      <DashboardProviders>
        <Probe into={seen} />
      </DashboardProviders>
    );
    const boom = new Error('read failed');
    await expect(
      seen[0].fetchQuery({
        queryKey: ['providers-sink-query'],
        queryFn: () => Promise.reject(boom),
        retry: false,
      })
    ).rejects.toBe(boom);
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(boom, {
      source: 'react-query',
      kind: 'query',
      queryKey: ['providers-sink-query'],
    });
  });

  it('reports a failed mutation through the MutationCache sink on the provided client', async () => {
    captureError.mockClear();
    const seen = [];
    render(
      <DashboardProviders>
        <Probe into={seen} />
      </DashboardProviders>
    );
    const boom = new Error('write failed');
    await expect(
      seen[0]
        .getMutationCache()
        .build(seen[0], {
          mutationKey: ['providers-sink-mutation'],
          mutationFn: () => Promise.reject(boom),
        })
        .execute()
    ).rejects.toBe(boom);
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(boom, {
      source: 'react-query',
      kind: 'mutation',
      mutationKey: ['providers-sink-mutation'],
    });
  });
});
