import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { i18n } from '@lingui/core';
import { messages as coachedEs } from '../../../locales/coached/es.po';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GRADING } from '../../../../scripts/gradingWords.mjs';
import { readSavedWorkout } from '../../../live-erg/liveErgFlag.js';
import { midZoneWatts } from '../../../live-erg/intervalModel.js';
import {
  clearBeatSession,
  getBeatSession,
} from '../../../services/beatSessionState.js';
import CoachedSessions from '../CoachedSessions.jsx';

function wrap(ui) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  window.localStorage.clear();
  clearBeatSession();
});

afterEach(() => {
  window.localStorage.clear();
  clearBeatSession();
});

describe('CoachedSessions component', () => {
  it('renders all four cards in EN and ES with approved ranges, zones and zero grading words', () => {
    const { container, rerender } = wrap(
      <CoachedSessions
        locale="en"
        cpOverride={250}
        cpLoadingOverride={false}
        onSelect={vi.fn()}
      />
    );
    expect(screen.getByTestId('coached-card-steady')).toBeTruthy();
    expect(screen.getByTestId('coached-card-threshold')).toBeTruthy();
    expect(screen.getByTestId('coached-card-hard')).toBeTruthy();
    expect(screen.getByTestId('coached-card-stepdown')).toBeTruthy();

    const text = container.textContent;
    expect(text).toContain('COACHED SESSIONS');
    expect(text).toContain('Warm up first');
    expect(text).toContain('18–20 spm');
    expect(text).toContain('24–26 spm');
    expect(text).toContain('28–30 spm');
    expect(text).toContain('UT2');
    expect(text).toContain('TR');
    expect(text).toContain('AN');
    for (const word of GRADING) {
      expect(text.toLowerCase()).not.toMatch(new RegExp(`\\b${word}\\b`, 'i'));
    }

    // Spanish comes from the lazy coached catalog through Lingui.
    act(() => {
      i18n.load('es', coachedEs);
      i18n.activate('es');
    });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    rerender(
      <QueryClientProvider client={qc}>
        <CoachedSessions
          locale="es"
          cpOverride={250}
          cpLoadingOverride={false}
          onSelect={vi.fn()}
        />
      </QueryClientProvider>
    );
    expect(container.textContent).toContain('SESIONES GUIADAS');
    expect(container.textContent).toContain('Constante 3 × 12');
    expect(container.textContent).toContain('Calienta primero');
    const es = container.textContent;
    // Card structure, duration, zone and rate labels are translated too.
    expect(es).toContain('3 × 12:00 · 1:00 de descanso');
    expect(es).toContain('1.000 / 750 / 500 / 250 m · 2:00 de descanso');
    expect(es).toContain('Umbral 4 × 8');
    expect(es).toContain('Duro 6 × 3');
    expect(es).toContain('Descendente 1000/750/500/250');
    expect(es).toContain('38 min');
    expect(es).toContain('18–20 spm');
    expect(es).toContain('UT2');
    expect(es).not.toContain(' rest');
    expect(es).not.toContain('COACHED SESSIONS');
    cleanup();
    act(() => i18n.activate('en'));
  });

  it('saves CP-scaled plan with numeric target 19 spm and selects session on tap', () => {
    const onSelect = vi.fn();
    wrap(
      <CoachedSessions
        cpOverride={250}
        cpLoadingOverride={false}
        onSelect={onSelect}
      />
    );
    fireEvent.click(screen.getByTestId('coached-card-steady'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    const saved = readSavedWorkout();
    expect(saved.ints).toHaveLength(3);
    expect(saved.ints[0].watts).toBe(midZoneWatts(250, 'UT2'));
    expect(saved.ints[0].rate).toBe(19);
    expect(getBeatSession().sessionId).toBe('steady');
  });

  it('waits for CP loading to resolve before saving targets (Gate 2 clarification 3)', () => {
    const onSelect = vi.fn();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <CoachedSessions
          cpOverride={null}
          cpLoadingOverride={true}
          onSelect={onSelect}
        />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByTestId('coached-card-threshold'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(readSavedWorkout()).toBeNull();
    expect(screen.getByText('Loading targets…')).toBeTruthy();

    rerender(
      <QueryClientProvider client={qc}>
        <CoachedSessions
          cpOverride={250}
          cpLoadingOverride={false}
          onSelect={onSelect}
        />
      </QueryClientProvider>
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
    const saved = readSavedWorkout();
    expect(saved.ints[0].watts).toBe(midZoneWatts(250, 'TR'));
    expect(saved.ints[0].rate).toBe(25);
    expect(getBeatSession().sessionId).toBe('threshold');
  });
});
