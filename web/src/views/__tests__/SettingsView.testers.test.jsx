import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';

// Settings > Password is a testers-build section (#792): there on a testers
// build, absent on the owner's.
const mocks = vi.hoisted(() => ({ testers: false, concept2: false }));
vi.mock('../TrainingSettingsSection.jsx', () => ({ default: () => null }));
vi.mock('../AdvancedSettingsSection.jsx', () => ({ default: () => null }));
vi.mock('../../utils/testersBuild.js', () => ({
  isTestersBuild: () => mocks.testers,
}));
vi.mock('../../components/StravaConnectPanel.jsx', () => ({
  default: () => <div data-testid="strava-panel" />,
}));
vi.mock('../../utils/concept2Flag.js', () => ({
  isConcept2Enabled: () => mocks.concept2,
}));
vi.mock('../../components/Concept2ConnectPanel.jsx', () => ({
  default: () => <div data-testid="concept2-panel" />,
}));
vi.mock('../../components/ChangePasswordPanel.jsx', () => ({
  default: () => <div data-testid="password-panel" />,
}));

import SettingsView from '../SettingsView.jsx';

beforeEach(() => {
  mocks.testers = false;
  mocks.concept2 = false;
});

describe('SettingsView password section', () => {
  it('is absent on the owner’s build', () => {
    render(<SettingsView />);
    expect(screen.queryByText('Password')).toBeNull();
    expect(screen.queryByTestId('password-panel')).toBeNull();
  });

  it('shows, lazily, on a testers build', async () => {
    mocks.testers = true;
    render(<SettingsView />);
    expect(
      screen.getByRole('heading', { name: 'Password' })
    ).toBeInTheDocument();
    expect(await screen.findByTestId('password-panel')).toBeInTheDocument();
  });
});

// Concept2 Logbook (#1002 AC1): per user, so it shows wherever its flag is on,
// a testers build included; Strava stays the owner's only.
describe('SettingsView Concept2 panel', () => {
  it('is absent with the flag off', () => {
    render(<SettingsView />);
    expect(screen.queryByTestId('concept2-panel')).toBeNull();
    expect(screen.getByTestId('strava-panel')).toBeInTheDocument();
  });

  it('shows, lazily, under Integrations with the flag on', async () => {
    mocks.concept2 = true;
    render(<SettingsView />);
    expect(
      screen.getByRole('heading', { name: 'Integrations' })
    ).toBeInTheDocument();
    expect(await screen.findByTestId('concept2-panel')).toBeInTheDocument();
    expect(screen.getByTestId('strava-panel')).toBeInTheDocument();
  });

  it('shows on a testers build without Strava', async () => {
    mocks.concept2 = true;
    mocks.testers = true;
    render(<SettingsView />);
    expect(await screen.findByTestId('concept2-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('strava-panel')).toBeNull();
  });

  it('a testers build with the flag off has no Integrations at all', () => {
    mocks.testers = true;
    render(<SettingsView />);
    expect(screen.queryByRole('heading', { name: 'Integrations' })).toBeNull();
  });
});
