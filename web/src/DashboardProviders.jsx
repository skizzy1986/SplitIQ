import { useContext } from 'react';
import { QueryClientContext, QueryClientProvider } from '@tanstack/react-query';
import { createDashboardQueryClient } from './utils/dashboardQueryClient.js';

// One client for the signed-in dashboard, created the first time it is needed
// and kept for the page's life (main.jsx used to build it at module scope).
let dashboardClient;
const sharedClient = () => (dashboardClient ??= createDashboardQueryClient());

// Provides the dashboard's client unless one already sits above. The reuse is
// load-bearing: a test, or any host that supplies its own client, must keep
// that client, because AuthGate reads it from context to clear the cache when
// the signed-in account changes (AuthGate.account.test.jsx fails without it).
export default function DashboardProviders({ children }) {
  const outer = useContext(QueryClientContext);
  if (outer) return children;
  return (
    <QueryClientProvider client={sharedClient()}>
      {children}
    </QueryClientProvider>
  );
}
