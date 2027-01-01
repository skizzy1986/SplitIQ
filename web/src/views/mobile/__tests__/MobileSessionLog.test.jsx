import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const sessions = vi.fn();
vi.mock('../../../hooks/useSessions.js', () => ({
  useSessions: (...args) => sessions(...args),
}));
const connection = vi.fn();
const pushes = vi.fn();
vi.mock('../../../hooks/useConcept2Connection.js', () => ({
  useConcept2Connection: (...args) => connection(...args),
}));
vi.mock('../../../hooks/useConcept2Pushes.js', () => ({
  useConcept2Pushes: (...args) => pushes(...args),
}));
vi.mock('../../../hooks/useConcept2Push.js', () => ({
  useConcept2Push: () => ({ mutate: vi.fn(), isPending: false }),
}));
import MobileSessionLog from '../MobileSessionLog.jsx';

const row = (id, label, type, status) => ({
  id,
  label,
  type,
  status,
  date: '8/7/26',
});
beforeEach(() => {
  sessions.mockReset();
  connection.mockReset();
  pushes.mockReset();
});

it('requests complete history and renders rows beyond the old 50-session window', () => {
  sessions.mockReturnValue({
    data: Array.from({ length: 61 }, (_, i) =>
      row(i, `Session ${i}`, 'erg', 'completed')
    ),
    isLoading: false,
  });
  render(<MobileSessionLog />);
  expect(sessions).toHaveBeenCalledWith({ mode: 'all' });
  expect(screen.getByText('Session 60')).toBeInTheDocument();
  expect(screen.getByText('61 logged')).toBeInTheDocument();
});

it('shows cancelled history with a badge, excludes planned/Test, and counts completed statuses only', () => {
  sessions.mockReturnValue({
    data: [
      row(1, 'Actual erg', 'erg', 'actual'),
      row(2, 'Completed lift', 'strength', 'completed'),
      row(3, 'Saved erg', 'erg', 'logged'),
      row(4, 'Skipped erg', 'erg', 'cancelled'),
      row(5, 'Future erg', 'erg', 'planned'),
      row(6, 'Calibration test', 'Test', 'completed'),
    ],
    isLoading: false,
  });
  render(<MobileSessionLog />);
  expect(screen.getByText('3 logged')).toBeInTheDocument();
  expect(screen.getByText('Skipped erg')).toBeInTheDocument();
  expect(screen.getByText('Cancelled')).toBeInTheDocument();
  expect(screen.queryByText('Future erg')).toBeNull();
  expect(screen.queryByText('Calibration test')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Erg', exact: true }));
  expect(screen.getByText('2 logged')).toBeInTheDocument();
  expect(screen.queryByText('Completed lift')).toBeNull();
  expect(screen.getByText('Skipped erg')).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: 'Strength', exact: true })
  );
  expect(screen.getByText('1 logged')).toBeInTheDocument();
  expect(screen.getByText('Completed lift')).toBeInTheDocument();
  expect(screen.queryByText('Skipped erg')).toBeNull();
});

it('preserves raw types, metrics and labels while keeping the rowing-name filter', () => {
  sessions.mockReturnValue({
    data: [
      {
        ...row(1, 'Evening row', 'rowing', 'completed'),
        duration: 45,
        srpe: 6,
        avg_watts: 180,
      },
      { ...row(2, 'Bike ride', 'cycling', 'completed'), distance_m: 12000 },
      row(3, 'Upper strength', 'strength', 'cancelled'),
    ],
    isLoading: false,
  });
  render(<MobileSessionLog />);
  expect(screen.getByText('180w')).toBeInTheDocument();
  expect(screen.getByText('45 min')).toBeInTheDocument();
  expect(screen.getByText('RPE 6')).toBeInTheDocument();
  expect(screen.getByText('12.0km')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Erg', exact: true }));
  expect(screen.getByText('Evening row')).toBeInTheDocument();
  expect(screen.queryByText('Bike ride')).toBeNull();
});

it('makes completed erg and cycling rows real links to their session page', () => {
  sessions.mockReturnValue({
    data: [
      row(11, 'Morning erg', 'erg', 'completed'),
      row(12, 'Club ride', 'ride', 'actual'),
      row(13, 'Upper strength', 'strength', 'completed'),
      row(14, 'Skipped erg', 'erg', 'cancelled'),
    ],
    isLoading: false,
  });
  render(<MobileSessionLog />);
  const erg = screen.getByRole('link', { name: /Morning erg/ });
  expect(erg).toHaveAttribute('href', '#/session/11');
  expect(erg).toHaveAttribute('data-session-link', '11');
  expect(erg.style.minHeight).toBe('44px');
  expect(screen.getByRole('link', { name: /Club ride/ })).toHaveAttribute(
    'href',
    '#/session/12'
  );
  expect(screen.getAllByRole('link')).toHaveLength(2);
});

it('shows an empty history when only planned sessions exist', () => {
  sessions.mockReturnValue({
    data: [row(1, 'Next week', 'erg', 'planned')],
    isLoading: false,
  });
  render(<MobileSessionLog />);
  expect(screen.getByText('0 logged')).toBeInTheDocument();
  expect(screen.getByText('No sessions found')).toBeInTheDocument();
  expect(screen.queryByText('Next week')).toBeNull();
});

// The Concept2 Logbook push (#1002 AC2): with the flag on and a connection,
// an eligible row gets the control as a sibling below its link, never inside.
describe('Concept2 push on the phone session log', () => {
  afterEach(() => vi.unstubAllEnvs());

  const live = {
    ...row(31, 'Live 5k', 'erg', 'logged'),
    source: 'bluetooth',
    distance_m: 5000,
    duration: '20:31',
  };

  it('renders Send to Concept2 below an eligible row, outside its link', async () => {
    vi.stubEnv('VITE_CONCEPT2_ENABLED', 'true');
    connection.mockReturnValue({ isConnected: true, needsReconnect: false });
    pushes.mockReturnValue({ pushes: new Map() });
    sessions.mockReturnValue({
      data: [live, row(32, 'Imported row', 'erg', 'completed')],
      isLoading: false,
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MobileSessionLog />
      </QueryClientProvider>
    );
    const send = await screen.findByRole('button', {
      name: 'Send to Concept2',
    });
    expect(send.closest('a')).toBeNull();
    // Imported history gets no control.
    expect(
      screen.getAllByRole('button', { name: 'Send to Concept2' })
    ).toHaveLength(1);
  });

  it('renders nothing while not connected', async () => {
    vi.stubEnv('VITE_CONCEPT2_ENABLED', 'true');
    connection.mockReturnValue({ isConnected: false, needsReconnect: false });
    pushes.mockReturnValue({ pushes: new Map() });
    sessions.mockReturnValue({ data: [live], isLoading: false });
    render(<MobileSessionLog />);
    await act(async () => {});
    expect(
      screen.queryByRole('button', { name: 'Send to Concept2' })
    ).toBeNull();
  });

  it('does not read Concept2 at all with the flag off', () => {
    sessions.mockReturnValue({ data: [live], isLoading: false });
    render(<MobileSessionLog />);
    expect(connection).not.toHaveBeenCalled();
    expect(pushes).not.toHaveBeenCalled();
  });
});
