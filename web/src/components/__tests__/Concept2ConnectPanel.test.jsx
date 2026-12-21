import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

const connectionMock = vi.fn();
const startMutate = vi.fn();
const disconnectMutate = vi.fn();
const disconnectReset = vi.fn();
const weightMutate = vi.fn();
let native = false;
let startState;
let disconnectState;
let weightState;

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native },
}));
vi.mock('../../hooks/useConcept2Connection.js', () => ({
  useConcept2Connection: () => connectionMock(),
}));
vi.mock('../../hooks/useConcept2Connect.js', () => ({
  useConcept2Connect: () => ({
    start: { ...startState, mutate: startMutate },
    disconnect: {
      ...disconnectState,
      mutate: disconnectMutate,
      reset: disconnectReset,
    },
  }),
}));
vi.mock('../../hooks/useConcept2WeightClass.js', () => ({
  useConcept2WeightClass: () => ({ ...weightState, mutate: weightMutate }),
}));

import Concept2ConnectPanel from '../Concept2ConnectPanel.jsx';

const idle = () => ({ isPending: false, isError: false, isSuccess: false });
const row = (over = {}) => ({
  user_id: 'u',
  weight_class: 'H',
  connected_at: '2026-12-20T10:00:00Z',
  needs_reconnect: false,
  ...over,
});
function state(connection, extra = {}) {
  connectionMock.mockReturnValue({
    connection,
    isConnected: !!connection,
    needsReconnect: connection?.needs_reconnect === true,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    ...extra,
  });
}

let realLocation;
let replaceState;
beforeEach(() => {
  vi.clearAllMocks();
  native = false;
  startState = idle();
  disconnectState = idle();
  weightState = idle();
  realLocation = window.location;
  replaceState = vi.spyOn(window.history, 'replaceState');
});
afterEach(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: realLocation,
  });
  vi.restoreAllMocks();
});

describe('Concept2ConnectPanel — not connected (AC1, AC14)', () => {
  it('shows Concept2 Logbook with Connect, disabled until a weight class is chosen', () => {
    state(null);
    render(<Concept2ConnectPanel />);
    expect(screen.getByText('CONCEPT2 LOGBOOK')).toBeInTheDocument();
    expect(screen.getByText('Not connected')).toBeInTheDocument();
    const connect = screen.getByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    // No default: neither class is pre-picked.
    expect(
      screen.getByRole('radio', { name: 'Heavyweight (H)' })
    ).not.toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'Lightweight (L)' })
    ).not.toBeChecked();
    // No kg thresholds are stated.
    expect(document.body.textContent).not.toMatch(/kg/i);

    fireEvent.click(screen.getByRole('radio', { name: 'Lightweight (L)' }));
    expect(connect).toBeEnabled();
    fireEvent.click(connect);
    expect(startMutate).toHaveBeenCalledWith('L');
  });

  it('shows a start failure', () => {
    state(null);
    startState = { ...idle(), isError: true };
    render(<Concept2ConnectPanel />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not start the Concept2 connection'
    );
  });

  it('on the Android app sends the user to the web instead', () => {
    native = true;
    state(null);
    render(<Concept2ConnectPanel />);
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    expect(
      screen.getByText('Connect from SplitIQ on the web.')
    ).toBeInTheDocument();
  });
});

describe('Concept2ConnectPanel — connected (AC1, AC13, AC14)', () => {
  it('shows Connected and an editable weight class', () => {
    state(row({ weight_class: 'H' }));
    render(<Concept2ConnectPanel />);
    expect(screen.getByText('Connected')).toBeInTheDocument();
    const select = screen.getByLabelText('Weight class');
    expect(select).toHaveValue('H');
    fireEvent.change(select, { target: { value: 'L' } });
    expect(weightMutate).toHaveBeenCalledWith('L');
  });

  it('disconnects only after an inline confirmation that says the results stay', () => {
    state(row());
    render(<Concept2ConnectPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(disconnectMutate).not.toHaveBeenCalled();
    const group = screen.getByRole('group', { name: 'Disconnect Concept2?' });
    expect(group).toHaveTextContent('Your Logbook results stay');
    const buttons = screen.getAllByRole('button', { name: 'Disconnect' });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(disconnectMutate).toHaveBeenCalledTimes(1);
  });

  it('cancel closes the confirmation without disconnecting', () => {
    state(row());
    render(<Concept2ConnectPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group')).toBeNull();
    expect(disconnectMutate).not.toHaveBeenCalled();
  });
});

describe('Concept2ConnectPanel — needs reconnect (AC8)', () => {
  it('offers Reconnect Concept2 with the stored class preselected', () => {
    state(row({ needs_reconnect: true, weight_class: 'L' }));
    render(<Concept2ConnectPanel />);
    expect(screen.getAllByText('Reconnect Concept2').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('radio', { name: 'Lightweight (L)' })
    ).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect Concept2' }));
    expect(startMutate).toHaveBeenCalledWith('L');
  });
});

describe('Concept2ConnectPanel — loading and errors', () => {
  it('a failed read is not "not connected"', () => {
    state(null, { isError: true });
    render(<Concept2ConnectPanel />);
    expect(
      screen.getByText('Could not read the Concept2 connection')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
  });
});

describe('Concept2ConnectPanel — the OAuth return (AC1)', () => {
  it('announces the return once and clears it from the URL', () => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: {
        ...realLocation,
        pathname: '/',
        search: '?concept2=connected',
        hash: '#/settings',
      },
    });
    replaceState.mockImplementation(() => {});
    state(row());
    render(<Concept2ConnectPanel />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Concept2 Logbook connected.'
    );
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/#/settings');
  });
});
