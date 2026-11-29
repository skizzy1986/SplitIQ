import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import DashboardProviders from '../DashboardProviders.jsx';

function Probe({ into }) {
  into.push(useQueryClient());
  return null;
}

describe('DashboardProviders', () => {
  it('provides a client when none sits above it', () => {
    const seen = [];
    render(
      <DashboardProviders>
        <Probe into={seen} />
      </DashboardProviders>
    );
    expect(seen[0]).toBeInstanceOf(QueryClient);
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
});
